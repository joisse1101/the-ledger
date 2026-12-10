import asyncio
import json
import threading
from datetime import datetime, timedelta, timezone

import pytest
from log_events import events

from app.repositories.db import paths
from app.domain.context import tail
from app.domain.pending_decisions import PendingDecisions

T0 = datetime(2026, 1, 1, 12, 0, 0, tzinfo=timezone.utc)
EIGHT_HOURS = 8 * 3600.0


class Clock:
    """One fake time source for both the monotonic and the wall clock the store takes."""

    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now

    def wall(self):
        return T0 + timedelta(seconds=self.now)


def make_store(clock=None, **kwargs):
    clock = clock or Clock()
    return PendingDecisions(clock=clock, wall_clock=clock.wall, **kwargs), clock


def never_active(_session_id):
    return None


# ---------------------------------------------------------------- register / answer / resolve


def test_register_then_answer_resolves_the_waiter():
    store, _ = make_store()

    async def run():
        task = asyncio.create_task(store.request_decision("s1", "Bash", {"command": "ls"}))
        await asyncio.sleep(0)  # let request_decision register before answering
        pending = store.peek("s1")
        assert pending["tool_name"] == "Bash"
        assert pending["tool_input"] == {"command": "ls"}
        assert store.answer("s1", pending["id"], {"decision": "allow"}) is True
        return await task

    assert asyncio.run(run()) == {"decision": "allow"}
    assert store.peek("s1") is None


def test_answer_carries_a_deny_reason_and_question_answers():
    store, _ = make_store()

    async def run():
        deny = asyncio.create_task(store.request_decision("s1", "Edit", {"file": "x.py"}))
        ask = asyncio.create_task(store.request_decision("s2", "AskUserQuestion", {"questions": []}))
        await asyncio.sleep(0)
        store.answer("s1", store.peek("s1")["id"], {"decision": "deny", "reason": "not now"})
        store.answer("s2", store.peek("s2")["id"], {"decision": "answer", "answers": {"Which?": "A"}})
        return await deny, await ask

    deny, ask = asyncio.run(run())

    assert deny == {"decision": "deny", "reason": "not now"}
    assert ask == {"decision": "answer", "answers": {"Which?": "A"}}


def test_answer_is_false_for_an_unknown_or_already_answered_prompt():
    store, _ = make_store()
    assert store.answer("nope", "missing", {"decision": "allow"}) is False

    async def run():
        task = asyncio.create_task(store.request_decision("s1", "Bash", {}))
        await asyncio.sleep(0)
        prompt_id = store.peek("s1")["id"]
        first = store.answer("s1", prompt_id, {"decision": "allow"})
        await task
        second = store.answer("s1", prompt_id, {"decision": "deny"})
        return first, second

    assert asyncio.run(run()) == (True, False)


def test_two_prompts_for_one_session_keep_independent_ids():
    store, _ = make_store()

    async def run():
        first = asyncio.create_task(store.request_decision("s1", "Bash", {"command": "a"}))
        await asyncio.sleep(0)
        second = asyncio.create_task(store.request_decision("s1", "Bash", {"command": "b"}))
        await asyncio.sleep(0)

        pending = store.for_session("s1")
        assert [p["tool_input"]["command"] for p in pending] == ["a", "b"]  # oldest first
        assert pending[0]["id"] != pending[1]["id"]
        assert store.peek("s1") == pending[0]

        # answering the newer one first must not resolve the older one
        assert store.answer("s1", pending[1]["id"], {"decision": "deny", "reason": "no"}) is True
        assert (await second) == {"decision": "deny", "reason": "no"}
        assert first.done() is False
        assert [p["id"] for p in store.for_session("s1")] == [pending[0]["id"]]

        store.answer("s1", pending[0]["id"], {"decision": "allow"})
        return await first

    assert asyncio.run(run()) == {"decision": "allow"}


def test_one_session_pending_does_not_affect_another():
    store, _ = make_store()

    async def run():
        a = asyncio.create_task(store.request_decision("a", "Bash", {}))
        b = asyncio.create_task(store.request_decision("b", "Edit", {}))
        await asyncio.sleep(0)
        store.answer("a", store.peek("a")["id"], {"decision": "allow"})
        result_a = await a
        assert store.peek("b")["tool_name"] == "Edit"
        store.answer("b", store.peek("b")["id"], {"decision": "deny", "reason": "no"})
        return result_a, await b

    assert asyncio.run(run()) == ({"decision": "allow"}, {"decision": "deny", "reason": "no"})


def test_get_returns_one_prompt_or_none():
    store, _ = make_store()

    async def run():
        task = asyncio.create_task(store.request_decision("s1", "Bash", {"command": "ls"}))
        await asyncio.sleep(0)
        prompt_id = store.peek("s1")["id"]
        assert store.get("s1", prompt_id) == {
            "id": prompt_id, "tool_name": "Bash", "tool_input": {"command": "ls"}, "portal": False
        }
        assert store.get("s1", "other") is None
        assert store.get("s2", prompt_id) is None
        store.answer("s1", prompt_id, {"decision": "allow"})
        await task

    asyncio.run(run())


# ---------------------------------------------------------------- release with no answer


def test_clear_releases_the_waiter_with_no_answer():
    store, _ = make_store()

    async def run():
        task = asyncio.create_task(store.request_decision("s1", "Bash", {}))
        await asyncio.sleep(0)
        assert store.clear("s1", store.peek("s1")["id"]) is True
        return await task

    assert asyncio.run(run()) == {"decision": None}
    assert store.peek("s1") is None


def test_cancelled_waiter_drops_its_prompt():
    store, _ = make_store()

    async def run():
        task = asyncio.create_task(store.request_decision("s1", "Bash", {}))
        await asyncio.sleep(0)
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass

    asyncio.run(run())

    assert store.peek("s1") is None


def test_wait_elapsing_falls_back_to_no_answer():
    store, _ = make_store(max_age=0.05)

    result = asyncio.run(store.request_decision("s1", "Bash", {}))

    assert result == {"decision": None}
    assert store.peek("s1") is None


def test_answer_from_another_thread_wakes_the_waiter():
    store, _ = make_store()

    async def run():
        task = asyncio.create_task(store.request_decision("s1", "Bash", {}))
        await asyncio.sleep(0)
        prompt_id = store.peek("s1")["id"]
        worker = threading.Thread(target=store.answer, args=("s1", prompt_id, {"decision": "allow"}))
        worker.start()
        result = await asyncio.wait_for(task, timeout=2)
        worker.join()
        return result

    assert asyncio.run(run()) == {"decision": "allow"}


# ---------------------------------------------------------------- sweep (transcript clearing / max age)


def test_sweep_clears_a_prompt_when_a_later_line_was_written():
    store, clock = make_store()

    async def run():
        task = asyncio.create_task(store.request_decision("s1", "Bash", {}))
        await asyncio.sleep(0)
        prompt_id = store.peek("s1")["id"]
        clock.now = 5
        cleared = store.sweep(lambda sid: T0 + timedelta(seconds=3))
        return cleared, prompt_id, await task

    cleared, prompt_id, result = asyncio.run(run())

    assert cleared == [prompt_id]
    assert result == {"decision": None}
    assert store.peek("s1") is None


def test_sweep_keeps_a_prompt_whose_transcript_is_unchanged():
    store, clock = make_store()
    clock.now = 10  # the prompt is registered at T0+10

    async def run():
        task = asyncio.create_task(store.request_decision("s1", "Bash", {}))
        await asyncio.sleep(0)
        clock.now = 20
        # the newest line predates the prompt, or the transcript is unknown: still pending
        assert store.sweep(lambda sid: T0 + timedelta(seconds=9)) == []
        assert store.sweep(lambda sid: T0 + timedelta(seconds=10)) == []  # written at the same instant
        assert store.sweep(never_active) == []
        assert store.peek("s1") is not None
        store.clear("s1", store.peek("s1")["id"])
        await task

    asyncio.run(run())


def test_sweep_drops_a_prompt_past_the_max_age():
    store, clock = make_store(max_age=100)

    async def run():
        task = asyncio.create_task(store.request_decision("s1", "Bash", {}))
        await asyncio.sleep(0)
        clock.now = 99
        assert store.sweep(never_active) == []
        clock.now = 100
        cleared = store.sweep(never_active)
        return cleared, await task

    cleared, result = asyncio.run(run())

    assert len(cleared) == 1
    assert result == {"decision": None}
    assert store.peek("s1") is None


def test_sweep_only_clears_the_session_that_moved_on():
    store, clock = make_store()

    async def run():
        a = asyncio.create_task(store.request_decision("a", "Bash", {}))
        b = asyncio.create_task(store.request_decision("b", "Bash", {}))
        await asyncio.sleep(0)
        clock.now = 5
        store.sweep(lambda sid: T0 + timedelta(seconds=3) if sid == "a" else None)
        assert store.peek("a") is None
        assert store.peek("b") is not None
        store.clear("b", store.peek("b")["id"])
        return await a, await b

    assert asyncio.run(run()) == ({"decision": None}, {"decision": None})


def test_sweep_survives_a_failing_lookup():
    store, clock = make_store()

    def boom(sid):
        raise OSError("unreadable transcript")

    async def run():
        task = asyncio.create_task(store.request_decision("s1", "Bash", {}))
        await asyncio.sleep(0)
        clock.now = 5
        assert store.sweep(boom) == []
        assert store.peek("s1") is not None
        store.clear("s1", store.peek("s1")["id"])
        await task

    asyncio.run(run())


def test_sweep_clears_from_a_worker_thread():
    store, clock = make_store()

    async def run():
        task = asyncio.create_task(store.request_decision("s1", "Bash", {}))
        await asyncio.sleep(0)
        clock.now = 5
        worker = threading.Thread(target=store.sweep, args=(lambda sid: T0 + timedelta(seconds=3),))
        worker.start()
        result = await asyncio.wait_for(task, timeout=2)
        worker.join()
        return result

    assert asyncio.run(run()) == {"decision": None}


def test_sweep_uses_real_transcript_timestamps(isolated_db, write_transcript):
    """End to end with tail.latest_activity over a temporary transcript file."""
    path = paths.projects_dir() / paths.sanitize_project_path("/x/proj") / "s1.jsonl"
    stamp = lambda seconds: (T0 + timedelta(seconds=seconds)).isoformat()
    write_transcript(path, [{"type": "user", "timestamp": stamp(1)}, {"type": "assistant", "timestamp": stamp(2)}])
    store, clock = make_store()
    clock.now = 10
    lookup = lambda sid: tail.latest_activity(sid, "/x/proj")

    async def run():
        task = asyncio.create_task(store.request_decision("s1", "Bash", {}))
        await asyncio.sleep(0)
        assert store.sweep(lookup) == []  # nothing written since the prompt appeared

        clock.now = 15
        write_transcript(
            path,
            [
                {"type": "user", "timestamp": stamp(1)},
                {"type": "assistant", "timestamp": stamp(2)},
                {"type": "user", "timestamp": stamp(12)},  # the tool result, after the prompt at +10
            ],
        )
        assert len(store.sweep(lookup)) == 1
        return await task

    assert asyncio.run(run()) == {"decision": None}


def test_sweep_keeps_a_prompt_while_only_assistant_or_bookkeeping_lines_arrive(isolated_db, write_transcript):
    """Parallel tool calls: a later call of the same batch (an assistant line), or an attachment or
    system note, can be written while the first call's dialog is still open. Only a `user` line -
    the tool result - means the dialog was answered."""
    path = paths.projects_dir() / paths.sanitize_project_path("/x/proj") / "s1.jsonl"
    stamp = lambda seconds: (T0 + timedelta(seconds=seconds)).isoformat()
    store, clock = make_store()
    clock.now = 10
    lookup = lambda sid: tail.latest_activity(sid, "/x/proj")
    earlier = [{"type": "user", "timestamp": stamp(1)}]
    write_transcript(path, earlier)

    async def run():
        task = asyncio.create_task(store.request_decision("s1", "Bash", {}))
        await asyncio.sleep(0)

        clock.now = 12
        write_transcript(
            path,
            earlier
            + [
                {"type": "assistant", "timestamp": stamp(11)},  # the next tool_use of the batch
                {"type": "attachment", "timestamp": stamp(11.5)},
                {"type": "system", "timestamp": stamp(11.8)},
            ],
        )
        assert store.sweep(lookup) == []
        assert len(store.for_session("s1")) == 1

        clock.now = 14
        write_transcript(path, earlier + [{"type": "assistant", "timestamp": stamp(11)}, {"type": "user", "timestamp": stamp(13)}])
        assert len(store.sweep(lookup)) == 1  # the tool result
        return await task

    assert asyncio.run(run()) == {"decision": None}


# ---------------------------------------------------------------- Remote mode


def test_remote_mode_starts_off():
    store, _ = make_store()

    assert store.remote_mode() == {"enabled": False, "expires_at": None}
    assert store.remote_mode_enabled() is False


def test_remote_mode_can_be_switched_on_and_off():
    store, clock = make_store()

    store.set_remote_mode(True, EIGHT_HOURS)
    assert store.remote_mode_enabled() is True
    assert store.remote_mode() == {
        "enabled": True,
        "expires_at": (T0 + timedelta(hours=8)).isoformat(),
    }

    store.set_remote_mode(False)
    assert store.remote_mode() == {"enabled": False, "expires_at": None}


def test_remote_mode_expires_after_the_lifetime_passed_in():
    store, clock = make_store()
    store.set_remote_mode(True, 2 * 3600)

    assert store.remote_mode()["expires_at"] == (T0 + timedelta(hours=2)).isoformat()

    clock.now = 2 * 3600 - 1
    assert store.remote_mode_enabled() is True

    clock.now = 2 * 3600
    assert store.remote_mode_enabled() is False
    assert store.remote_mode() == {"enabled": False, "expires_at": None}


def test_turning_remote_mode_on_without_a_lifetime_is_refused():
    store, _ = make_store()

    with pytest.raises(ValueError):
        store.set_remote_mode(True)
    assert store.remote_mode_enabled() is False


def test_re_enabling_remote_mode_restarts_the_window():
    store, clock = make_store()
    store.set_remote_mode(True, EIGHT_HOURS)
    clock.now = 7 * 3600
    store.set_remote_mode(True, EIGHT_HOURS)

    clock.now = 9 * 3600  # past the first window, inside the second
    assert store.remote_mode_enabled() is True


def test_a_new_store_starts_off_like_a_restart():
    first, _ = make_store()
    first.set_remote_mode(True, EIGHT_HOURS)

    assert make_store()[0].remote_mode_enabled() is False


# ---------------------------------------------------------------- auto-approve


def test_auto_approve_and_relay_hook_start_off():
    store, _ = make_store()
    assert store.auto_approve_enabled("s1") is False
    assert store.last_auto_approved("s1") is None
    assert store.relay_hook_seen() is False


def test_the_first_register_marks_the_relay_hook_seen():
    store, _ = make_store()
    store.register("s1", "Bash", {"command": "ls"})
    assert store.relay_hook_seen() is True
    assert make_store()[0].relay_hook_seen() is False  # a new store is a restarted backend


def test_auto_approve_can_be_switched_per_session():
    store, _ = make_store()
    store.set_auto_approve("s1", True)
    assert store.auto_approve_enabled("s1") is True
    assert store.auto_approve_enabled("s2") is False
    store.set_auto_approve("s1", False)
    assert store.auto_approve_enabled("s1") is False


def test_auto_approve_expires_after_eight_hours():
    store, clock = make_store()
    store.set_auto_approve("s1", True)
    clock.now = 8 * 60 * 60 - 1
    assert store.auto_approve_enabled("s1") is True
    clock.now = 8 * 60 * 60
    assert store.auto_approve_enabled("s1") is False


def test_auto_approve_owner_is_none_when_off_or_set_by_the_pc():
    store, _ = make_store()
    assert store.auto_approve_owner("s1") is None
    store.set_auto_approve("s1", True)
    assert store.auto_approve_owner("s1") is None


def test_the_latest_switch_on_sets_the_owner_and_restarts_the_limit():
    store, clock = make_store()
    store.set_remote_mode(True, 20 * 3600)
    store.set_auto_approve("s1", True, owner="dev-a")
    assert store.auto_approve_owner("s1") == "dev-a"

    clock.now = 7 * 3600
    store.set_auto_approve("s1", True, owner="dev-b")
    assert store.auto_approve_owner("s1") == "dev-b"

    clock.now = 9 * 3600  # past the first 8 hours, inside the restarted ones
    assert store.auto_approve_enabled("s1") is True
    clock.now = 15 * 3600
    assert store.auto_approve_enabled("s1") is False
    assert store.auto_approve_owner("s1") is None


def test_switching_off_clears_the_entry_and_its_owner():
    store, _ = make_store()
    store.set_remote_mode(True, EIGHT_HOURS)
    store.set_auto_approve("s1", True, owner="dev-a")
    store.set_auto_approve("s1", False)  # the PC may switch off what a device switched on
    assert store.auto_approve_enabled("s1") is False
    assert store.auto_approve_owner("s1") is None


def test_switching_remote_mode_off_drops_device_entries():
    store, _ = make_store()
    store.set_remote_mode(True, EIGHT_HOURS)
    store.set_auto_approve("s1", True, owner="dev-a")
    store.set_remote_mode(False)
    store.set_remote_mode(True, EIGHT_HOURS)  # even once Remote mode is back on
    assert store.auto_approve_enabled("s1") is False
    assert store.auto_approve_owner("s1") is None


def test_remote_mode_expiry_drops_device_entries():
    store, clock = make_store()
    store.set_remote_mode(True, 2 * 3600)
    store.set_auto_approve("s1", True, owner="dev-a")
    clock.now = 2 * 3600
    assert store.remote_mode_enabled() is False  # the call that observes expiry
    store.set_remote_mode(True, 2 * 3600)
    assert store.auto_approve_enabled("s1") is False


def test_an_unobserved_remote_expiry_still_clears_device_entries_when_turned_on_again():
    store, clock = make_store()
    store.set_remote_mode(True, 2 * 3600)
    store.set_auto_approve("s1", True, owner="dev-a")
    clock.now = 3 * 3600  # expired, and nothing has looked since
    store.set_remote_mode(True, 2 * 3600)
    assert store.auto_approve_enabled("s1") is False


def test_a_device_entry_reads_off_while_remote_mode_is_off():
    store, clock = make_store()
    store.set_remote_mode(True, 2 * 3600)
    store.set_auto_approve("s1", True, owner="dev-a")
    clock.now = 2 * 3600  # Remote mode has expired but nobody has asked about it
    assert store.auto_approve_enabled("s1") is False
    assert store.auto_approve_owner("s1") is None


def test_a_pc_entry_survives_remote_mode_ending():
    store, clock = make_store()
    store.set_remote_mode(True, 2 * 3600)
    store.set_auto_approve("s1", True)
    store.set_remote_mode(False)
    assert store.auto_approve_enabled("s1") is True

    store.set_remote_mode(True, 3600)
    clock.now = 3600
    assert store.remote_mode_enabled() is False
    assert store.auto_approve_enabled("s1") is True
    assert store.auto_approve_owner("s1") is None


def test_a_prompt_is_not_auto_approved_for_a_device_after_remote_mode_expired():
    store, clock = make_store(max_age=0.05)
    store.set_remote_mode(True, 3600)
    store.set_auto_approve("s1", True, owner="dev-a")
    clock.now = 3600

    assert asyncio.run(store.request_decision("s1", "Edit", {"file_path": "x"})) == {"decision": None}
    assert store.last_auto_approved("s1") is None


def test_clearing_by_device_removes_only_that_devices_entries():
    store, _ = make_store()
    store.set_remote_mode(True, EIGHT_HOURS)
    store.set_auto_approve("pc", True)
    store.set_auto_approve("a1", True, owner="dev-a")
    store.set_auto_approve("a2", True, owner="dev-a")
    store.set_auto_approve("b1", True, owner="dev-b")

    store.clear_auto_approve_by("dev-a")

    assert store.auto_approve_enabled("a1") is False
    assert store.auto_approve_enabled("a2") is False
    assert store.auto_approve_enabled("pc") is True
    assert store.auto_approve_enabled("b1") is True
    assert store.auto_approve_owner("b1") == "dev-b"


def test_prune_drops_sessions_that_are_no_longer_live():
    store, _ = make_store()
    store.set_auto_approve("live", True)
    store.set_auto_approve("gone", True)
    store.register("gone", "Edit", {})
    store.approve_pending("gone")
    store.prune_auto_approve(["live"])
    assert store.auto_approve_enabled("live") is True
    assert store.auto_approve_enabled("gone") is False
    assert store.last_auto_approved("gone") is None


def test_a_plain_prompt_registered_while_on_is_answered_at_once():
    store, _ = make_store()
    store.set_auto_approve("s1", True)

    async def run():
        return await asyncio.wait_for(store.request_decision("s1", "Edit", {"file_path": "x"}), timeout=1)

    assert asyncio.run(run()) == {"decision": "allow"}
    assert store.peek("s1") is None
    assert store.last_auto_approved("s1") == {"tool_name": "Edit", "at": T0.isoformat()}


def test_a_prompt_is_not_answered_while_off():
    store, _ = make_store(max_age=0.05)
    assert asyncio.run(store.request_decision("s1", "Edit", {})) == {"decision": None}
    assert store.last_auto_approved("s1") is None


def test_questions_plans_and_dangerous_commands_stay_pending_while_on():
    store, _ = make_store()
    store.set_auto_approve("s1", True)

    async def run():
        tasks = [
            asyncio.create_task(store.request_decision("s1", "AskUserQuestion", {"questions": []})),
            asyncio.create_task(store.request_decision("s1", "ExitPlanMode", {})),
            asyncio.create_task(store.request_decision("s1", "Bash", {"command": "sudo rm x"})),
        ]
        await asyncio.sleep(0.01)
        pending = [p["tool_name"] for p in store.for_session("s1")]
        for prompt in store.for_session("s1"):
            store.answer("s1", prompt["id"], {"decision": "deny", "reason": None})
        await asyncio.gather(*tasks)
        return pending

    assert asyncio.run(run()) == ["AskUserQuestion", "ExitPlanMode", "Bash"]
    assert store.last_auto_approved("s1") is None


def test_another_session_is_unaffected():
    store, _ = make_store(max_age=0.05)
    store.set_auto_approve("s1", True)
    assert asyncio.run(store.request_decision("s2", "Edit", {})) == {"decision": None}


def test_approve_pending_answers_only_the_approvable_ones_once():
    store, _ = make_store()
    store.register("s1", "Edit", {})
    store.register("s1", "AskUserQuestion", {"questions": []})
    assert store.approve_pending("s1") == 1
    assert store.approve_pending("s1") == 0  # a second pass finds nothing left to approve
    assert [p["tool_name"] for p in store.for_session("s1")] == ["AskUserQuestion"]


def test_a_toggle_racing_a_register_answers_the_prompt_once():
    store, _ = make_store()
    prompt_id = store.register("s1", "Edit", {})
    # Both sides saw the flag and the prompt: the one that loses finds it gone.
    assert store.answer("s1", prompt_id, {"decision": "allow"}) is True
    assert store.approve_pending("s1") == 0


# ---------------------------------------------------------------- portal prompts


def test_a_portal_prompt_is_not_dropped_by_the_sweep_after_the_max_age():
    store, clock = make_store(max_age=100)

    async def run():
        task = asyncio.create_task(store.request_decision("s1", "Bash", {}, portal=True))
        await asyncio.sleep(0)
        clock.now = 3600
        cleared = store.sweep(lambda _sid: T0 + timedelta(days=1))  # newer transcript activity too
        still_pending = store.peek("s1") is not None
        store.answer("s1", store.peek("s1")["id"], {"decision": "allow"})
        return cleared, still_pending, await task

    cleared, still_pending, result = asyncio.run(run())

    assert cleared == []
    assert still_pending is True
    assert result == {"decision": "allow"}


def test_a_portal_wait_has_no_timeout():
    store, _ = make_store(max_age=0.05)

    async def run():
        task = asyncio.create_task(store.request_decision("s1", "Bash", {}, portal=True))
        await asyncio.sleep(0.3)  # six times the max age
        pending = store.peek("s1") is not None
        store.answer("s1", store.peek("s1")["id"], {"decision": "deny", "reason": "no"})
        return pending, await task

    pending, result = asyncio.run(run())

    assert pending is True
    assert result == {"decision": "deny", "reason": "no"}


def test_a_cancelled_portal_wait_withdraws_its_prompt():
    store, _ = make_store()

    async def run():
        task = asyncio.create_task(store.request_decision("s1", "Bash", {}, portal=True))
        await asyncio.sleep(0)
        assert store.peek("s1") is not None
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass

    asyncio.run(run())

    assert store.peek("s1") is None


def test_a_portal_prompt_registering_marks_the_relay_hook_seen():
    store, _ = make_store()
    store.register("s1", "Bash", {}, portal=True)
    assert store.relay_hook_seen() is True


def test_an_automatic_approval_logs_the_session_and_tool_once_and_never_the_input(logged):
    store, _ = make_store()
    store.register("s1", "Edit", {"file_path": "mock-distinctive-path", "new_string": "mock-distinctive-body"})
    store.register("s1", "AskUserQuestion", {"questions": []})

    store.approve_pending("s1")
    store.approve_pending("s1")  # nothing left to approve: no second line

    assert events(logged) == [("prompt.auto_approved", "INFO", {"session": "s1", "tool": "Edit"})]
    assert "mock-distinctive" not in json.dumps(logged)


def test_a_prompt_that_auto_approve_leaves_pending_logs_nothing(logged):
    store, _ = make_store()
    store.register("s1", "Bash", {"command": "sudo rm x"})

    store.approve_pending("s1")

    assert events(logged) == []
