"""How a pickup is found: the handover's session taking a new message, or a new session whose first prompt
names the follow-up. Mock transcripts only; nothing starts `claude`."""

import json
from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.core import headless
from app.core.linked_issue import LINK_MAX, IssueRef
from app.domain.live_snapshot import LiveSnapshot
from app.repositories import claude_transcripts, linked_issue_store, session_log_store as store
from app.repositories.db import paths, scanner, snapshot
from app.schemas.follow_ups import NOTE_MAX
from app.services import (
    checkpoint_flag_service, continue_service, follow_up_service as service, message_flag_service, note_service,
    session_log_service,
)
from app.services.errors import Conflict
from test_api_data import _add_session

CWD = "/h/alpha"
POINTER = "handover-build-the-parser-mock-a.md"


def _later(minutes):
    return (datetime.now(timezone.utc) + timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch):
    write_config(isolated_db / "claude.json", {})
    monkeypatch.setattr(deps, "live", LiveSnapshot(
        load_sessions=lambda: [], live_context=lambda i, c: None, transcript_activity=lambda i, c: None, ttl=0,
    ))

    class World:
        @staticmethod
        def session(session_id, text, ts, cwd=CWD):
            _add_session(isolated_db, write_transcript, session_id, cwd, text=text, ts=ts)
            snapshot.refresh()

        @staticmethod
        def unscanned_message(session_id):
            """A message the snapshot has not rescanned yet."""
            path = isolated_db / "projects" / paths.sanitize_project_path(CWD) / f"{session_id}.jsonl"
            line = {"type": "user", "timestamp": _later(1), "sessionId": session_id, "message": {"content": "more"}}
            with path.open("a", encoding="utf-8") as f:
                f.write(json.dumps(line) + "\n")

        @staticmethod
        def append(session_id, *lines):
            path = isolated_db / "projects" / paths.sanitize_project_path(CWD) / f"{session_id}.jsonl"
            with path.open("a", encoding="utf-8") as f:
                for line in lines:
                    f.write(json.dumps(line) + "\n")
            snapshot.refresh()

        @staticmethod
        def message(session_id, text="and one more thing"):
            World.append(session_id, {
                "type": "user", "timestamp": _later(1), "sessionId": session_id, "message": {"content": text},
            })

    World.session("mock-a", "build the parser", "2026-12-15T01:00:00Z")
    return World


def _hand_over(message_count=1, pointer=POINTER):
    handover = session_log_service.save_handover("mock-a", "## Goal\nx", pointer, message_count=message_count)
    return service.create_for_handover("mock-a", handover)["id"]


def _flag(kind="fix-later"):
    return service.flag_session("mock-a", kind)["follow_up"]["id"]


def _status(follow_up_id):
    return store.get_follow_up(follow_up_id)["status"]


def _pickups(follow_up_id):
    return [
        (e["how"], e["session_id"]) for e in store.list_events([follow_up_id])[follow_up_id]
        if e["kind"] == "picked_up" and not e["undone_at"]
    ]


def _refresh(times=1):
    return [service.reconcile(force=True) for _ in range(times)]


def _undo_pickup(follow_up_id):
    step = service.get_follow_up(follow_up_id)["steps"][-1]
    assert step["kind"] == "picked_up"
    service.undo(follow_up_id, step["action_id"])


def test_a_new_message_in_the_handed_over_session_picks_it_up(world):
    follow_up_id = _hand_over()
    world.message("mock-a")

    assert _refresh(2) == [1, 0]
    assert _status(follow_up_id) == "done" and _pickups(follow_up_id) == [("session_id", "mock-a")]


def test_a_turn_running_without_a_new_message_picks_nothing_up(world):
    follow_up_id = _hand_over()
    live = [{"session_id": "mock-a", "status": "working", "cwd": CWD, "title": "t", "first_prompt": "",
             "started_at": None}]

    assert service.reconcile(live, force=True) == 0
    assert _status(follow_up_id) == "waiting"


def test_metadata_without_a_new_message_does_not_count(world):
    follow_up_id = _hand_over()
    world.append("mock-a", {"type": "summary", "summary": "x", "leafUuid": "u"})

    assert _refresh() == [0]
    assert _status(follow_up_id) == "waiting"


def test_with_no_stored_count_a_transcript_updated_well_after_the_handover_counts(world):
    follow_up_id = _hand_over(message_count=None)
    assert _refresh() == [0]

    world.append("mock-a", {
        "type": "user", "timestamp": _later(5), "sessionId": "mock-a", "message": {"content": "more"},
    })

    assert _refresh() == [1] and _status(follow_up_id) == "done"


def test_a_session_started_from_the_copied_prompt_picks_the_handover_up(world):
    follow_up_id = _hand_over()
    prompt = session_log_service.get_handover("mock-a")["resume_prompt"]
    assert f"(Ledger follow-up FU-{follow_up_id})" in prompt
    world.session("mock-b", prompt, _later(5))

    assert _refresh(2) == [1, 0]
    assert _status(follow_up_id) == "done" and _pickups(follow_up_id) == [("prompt", "mock-b")]
    assert store.handover_follow_ups_continued_by(["mock-b"]) == [follow_up_id]
    assert store.latest_handover("mock-a")["open"] is False


@pytest.mark.parametrize("prompt", [
    "Read ~/.claude/projects/p/memory/" + POINTER,
    "Issue: Resume: build the parser (Ledger issue #{id}). Read the handover, then continue.",
    "Continue (Ledger follow-up FU-{id}).",
])
def test_a_first_prompt_with_the_file_name_or_the_number_in_either_wording_counts(world, prompt):
    follow_up_id = _hand_over()
    world.session("mock-b", prompt.format(id=follow_up_id), _later(5))

    assert _refresh() == [1] and _pickups(follow_up_id) == [("prompt", "mock-b")]


def test_a_prompt_naming_a_longer_number_does_not_match(world):
    follow_up_id = _hand_over()
    world.session("mock-b", f"Ledger follow-up FU-{follow_up_id}0 and Ledger issue #{follow_up_id}0", _later(5))

    assert _refresh() == [0]


def test_a_session_that_started_before_the_handover_does_not_count(world):
    follow_up_id = _hand_over()
    world.session("mock-b", f"Ledger follow-up FU-{follow_up_id}", "2020-01-01T00:00:00Z")

    assert _refresh() == [0]


def test_the_ledgers_own_headless_run_that_quotes_the_prompt_does_not_count(world):
    follow_up_id = _hand_over()
    text = f"Ledger follow-up FU-{follow_up_id} {POINTER}"
    world.session("mock-h", text, _later(5), cwd=str(headless.headless_dir()))
    live = [{"session_id": "mock-h2", "status": "working", "cwd": str(headless.headless_dir()), "title": "h",
             "first_prompt": text, "started_at": _later(5)}]

    assert service.reconcile(live, force=True) == 0
    assert _status(follow_up_id) == "waiting"


def test_a_live_session_with_the_prompt_is_found_without_a_transcript_scan(world, monkeypatch):
    follow_up_id = _hand_over()
    monkeypatch.setattr(service, "_last_scan", 10**12)  # a scan was just done: live items only
    live = [{"session_id": "mock-b", "status": "working", "cwd": CWD, "title": "day two",
             "first_prompt": f"Ledger follow-up FU-{follow_up_id}", "started_at": _later(5)}]

    assert service.reconcile(live) == 1
    assert service.get_follow_up(follow_up_id)["steps"][-1]["session_title"] == "day two"


def test_a_fix_later_is_picked_up_by_a_new_session_that_names_it(world):
    follow_up_id = _flag()
    world.session("mock-b", f"Look at this (Ledger follow-up FU-{follow_up_id})", _later(5))

    assert _refresh(2) == [1, 0]
    assert _status(follow_up_id) == "picked-up" and _pickups(follow_up_id) == [("prompt", "mock-b")]


def test_a_bookmark_picked_up_by_prompt_stays_waiting_and_is_recorded_once(world):
    follow_up_id = _flag("bookmark")
    world.session("mock-b", f"Ledger follow-up FU-{follow_up_id}", _later(5))

    assert _refresh(2) == [1, 0]
    assert _status(follow_up_id) == "waiting" and _pickups(follow_up_id) == [("prompt", "mock-b")]


@pytest.mark.parametrize("kind", ["fix-later", "bookmark"])
def test_the_flagged_session_carrying_on_picks_nothing_up(world, kind):
    follow_up_id = _flag(kind)
    world.message("mock-a", f"Ledger follow-up FU-{follow_up_id}")

    assert _refresh() == [0] and _status(follow_up_id) == "waiting"


def test_an_undone_prompt_pickup_is_not_found_again(world):
    follow_up_id = _hand_over()
    world.session("mock-b", f"Ledger follow-up FU-{follow_up_id}", _later(5))
    _refresh()

    _undo_pickup(follow_up_id)

    assert _refresh(2) == [0, 0] and _status(follow_up_id) == "waiting"


def test_an_undone_same_session_pickup_holds_until_a_new_message(world):
    follow_up_id = _hand_over()
    world.message("mock-a")
    _refresh()

    _undo_pickup(follow_up_id)

    assert _refresh(2) == [0, 0] and _status(follow_up_id) == "waiting"
    world.message("mock-a", "and again")
    assert _refresh() == [1] and _status(follow_up_id) == "done"


def test_a_reopened_handover_holds_until_a_new_message(world):
    follow_up_id = _hand_over()
    world.message("mock-a")
    _refresh()

    service.reopen(follow_up_id)

    assert _refresh(2) == [0, 0] and _status(follow_up_id) == "waiting"
    world.message("mock-a", "and again")
    assert _refresh() == [1] and _status(follow_up_id) == "done"


def test_a_reopen_counts_messages_the_snapshot_has_not_scanned_yet(world):
    follow_up_id = _hand_over()
    world.message("mock-a")
    _refresh()
    world.unscanned_message("mock-a")

    service.reopen(follow_up_id)
    snapshot.refresh()

    assert _refresh() == [0] and _status(follow_up_id) == "waiting"
    world.message("mock-a", "and again")
    assert _refresh() == [1] and _status(follow_up_id) == "done"


def test_an_undo_counts_messages_the_snapshot_has_not_scanned_yet(world):
    follow_up_id = _hand_over()
    world.message("mock-a")
    _refresh()
    world.unscanned_message("mock-a")

    _undo_pickup(follow_up_id)
    snapshot.refresh()

    assert _refresh() == [0] and _status(follow_up_id) == "waiting"
    world.message("mock-a", "and again")
    assert _refresh() == [1] and _status(follow_up_id) == "done"


def test_messages_sent_while_it_was_done_do_not_count_after_an_undo(world):
    follow_up_id = _hand_over()
    done = service.mark_done(follow_up_id)["action_id"]
    world.message("mock-a")

    service.undo(follow_up_id, done)

    assert _refresh(2) == [0, 0] and _status(follow_up_id) == "waiting"


def test_an_undone_reopen_is_done_and_not_picked_up_again(world):
    follow_up_id = _hand_over()
    world.message("mock-a")
    _refresh()
    reopened = service.reopen(follow_up_id)["action_id"]

    service.undo(follow_up_id, reopened)
    world.message("mock-a", "and again")

    assert _refresh(2) == [0, 0] and _status(follow_up_id) == "done"


def test_reopening_again_after_an_undone_reopen_waits_for_a_new_message(world, monkeypatch):
    follow_up_id = _hand_over()
    world.message("mock-a")
    _refresh()
    stamp = _later(2)
    monkeypatch.setattr(service, "_stamp", lambda: stamp)  # every action in the same instant
    service.undo(follow_up_id, service.reopen(follow_up_id)["action_id"])
    world.message("mock-a", "while done")

    service.reopen(follow_up_id)

    assert _refresh(2) == [0, 0] and _status(follow_up_id) == "waiting"


def test_an_undone_pickup_put_back_is_still_the_ledgers_and_can_be_undone_again(world):
    follow_up_id = _hand_over()
    world.message("mock-a")
    _refresh()
    action_id = service.get_follow_up(follow_up_id)["steps"][-1]["action_id"]
    service.undo(follow_up_id, action_id)

    restored = service.restore(follow_up_id, action_id)["follow_up"]

    assert restored["status"] == "done" and restored["current_session"]["how"] == "session_id"
    assert _refresh() == [0]
    service.undo(follow_up_id, action_id)
    assert _refresh(2) == [0, 0] and _status(follow_up_id) == "waiting"


def test_restore_after_the_session_got_a_message_is_allowed_until_the_pickup_is_recorded(world):
    follow_up_id = _hand_over()
    world.message("mock-a")
    _refresh()
    action_id = service.get_follow_up(follow_up_id)["steps"][-1]["action_id"]
    service.undo(follow_up_id, action_id)
    world.message("mock-a", "and again")

    assert service.restore(follow_up_id, action_id)["follow_up"]["status"] == "done"
    service.undo(follow_up_id, action_id)
    world.message("mock-a", "once more")
    assert _refresh() == [1]
    with pytest.raises(Conflict):
        service.restore(follow_up_id, action_id)


def test_a_new_handover_starts_the_wait_from_its_own_count(world):
    follow_up_id = _hand_over()
    world.message("mock-a")
    _refresh()
    service.reopen(follow_up_id)

    assert _hand_over(message_count=2, pointer="handover-2.md") == follow_up_id
    assert _refresh() == [0]
    world.message("mock-a", "again")
    assert _refresh() == [1]


def test_reading_records_nothing(world):
    follow_up_id = _hand_over()
    world.message("mock-a")

    service.list_follow_ups()
    service.get_follow_up(follow_up_id)
    service.trace(follow_up_id)
    session_log_service.get_timeline()

    assert [e["kind"] for e in store.list_events([follow_up_id])[follow_up_id]] == ["handover_written"]


def test_the_follow_up_number_in_a_prompt_survives_the_scanners_normaliser():
    text = "Resume the work from the handover in my project memory:\n~/.claude/projects/p/memory/h.md\n" \
           "Read the handover, then continue where it stops (Ledger follow-up FU-153)."

    assert "Ledger follow-up FU-153" in scanner._normalize_snippet(text)


# --- the prompts Continue gives are picked up, read through the real scanner ----------------------------------

_LONG_NOTE = ("a very long note about the parser " * 600)[:NOTE_MAX]  # the longest note a request takes
_LONG_TITLE = "An exceedingly long title of a follow-up " * 7


def _continued(kind, world):
    """A follow-up of `kind` with the longest note and title it can carry."""
    if kind == "handover":
        return _hand_over()
    if kind == "fix-later-short":  # short enough for two issues to stand before the number
        return service.flag_session("mock-a", "fix-later", "Fix it.", "Parser")["follow_up"]["id"]
    if kind in ("fix-later", "bookmark"):
        return service.flag_session("mock-a", kind, _LONG_NOTE, _LONG_TITLE)["follow_up"]["id"]
    if kind.endswith("message"):
        flagged = message_flag_service.flag_message("mock-a", 0, kind.split("-on-")[0], _LONG_NOTE)
    elif kind.endswith("checkpoint"):
        row = store.add_checkpoint("mock-a", _later(0), _LONG_NOTE, "ledger", "ok", None, "")
        flagged = checkpoint_flag_service.flag_row("mock-a", row["id"], False, kind.split("-on-")[0], _LONG_NOTE)
    else:
        note = note_service.create_note("thought", _LONG_NOTE, None)
        flagged = note_service.flag_note(note["id"], "bookmark")
    return flagged["follow_up"]["id"]


@pytest.mark.parametrize("kind", [
    "handover", "fix-later", "fix-later-on-message", "bookmark", "bookmark-on-message", "bookmark-on-checkpoint",
    "bookmark-on-note", "fix-later-short",
])
@pytest.mark.parametrize("issues", [0, 2, LINK_MAX])
def test_a_session_started_with_the_prompt_is_picked_up(world, kind, issues):
    follow_up_id = _continued(kind, world)
    for number in range(1, issues + 1):
        provider, host, repo = (("github", "github.com", "alice/ui-library") if number % 2
                                else ("gitlab", "gitlab.example.com", "bob/mock-api"))
        linked_issue_store.add(follow_up_id, IssueRef(provider, host, repo, number), _later(0))
    prompt = continue_service.prompt_for(follow_up_id)["prompt"]
    assert prompt.count("\n- Git") == issues
    # What the scanner keeps of a first prompt still holds the number, not only a file name.
    assert f"(Ledger follow-up FU-{follow_up_id})" in scanner._normalize_snippet(prompt)

    world.session("mock-new", prompt, _later(1), cwd="/h/beta")

    assert service.reconcile(force=True) == 1
    assert _pickups(follow_up_id) == [("prompt", "mock-new")]


# ---- A handover the session saved itself, during its turn --------------------------------------------


def _save_during_turn():
    handover = session_log_service.save_handover("mock-a", "## Goal\nx", POINTER, source="session")
    return service.create_for_handover("mock-a", handover)["id"]


def _live(status):
    return [{"session_id": "mock-a", "title": "t", "first_prompt": "", "status": status, "started_at": None}]


def _count():
    return store.latest_handover("mock-a")["message_count"]


@pytest.mark.parametrize("status", ["working", "working-in-background", "needs-you", None])
def test_a_handover_saved_during_a_turn_is_not_picked_up_while_the_turn_runs(world, status):
    number = _save_during_turn()
    world.message("mock-a", "the rest of the turn")

    service.reconcile(_live(status), force=True)

    assert _count() is None and _status(number) == "waiting"


@pytest.mark.parametrize("status", ["your-turn", "handed-over"])
def test_the_count_is_filled_when_the_turn_ends_and_a_later_message_picks_up(world, status):
    number = _save_during_turn()
    world.message("mock-a", "the rest of the turn")

    service.reconcile(_live(status), force=True)
    assert _count() == 2 and _status(number) == "waiting"

    world.message("mock-a")
    service.reconcile(_live(status), force=True)

    assert _status(number) == "done" and _pickups(number) == [("session_id", "mock-a")]


def test_an_open_sessions_new_message_counts_before_the_next_rescan(world):
    number = _save_during_turn()
    service.reconcile(_live("your-turn"))

    world.unscanned_message("mock-a")
    service.reconcile(_live("working"))

    assert _status(number) == "done" and _pickups(number) == [("session_id", "mock-a")]


def test_an_open_sessions_file_is_read_only_when_it_changed(world, monkeypatch):
    follow_up_id = _hand_over()
    reads = []
    count = claude_transcripts.current_message_count
    monkeypatch.setattr(claude_transcripts, "current_message_count", lambda t: reads.append(t.session_id) or count(t))

    for _ in range(3):
        service.reconcile(_live("your-turn"))

    assert reads == ["mock-a"] and _status(follow_up_id) == "waiting"


def test_a_session_gone_at_once_stays_waiting(world):
    number = _save_during_turn()

    service.reconcile([], force=True)
    service.reconcile([], force=True)

    assert _count() == 1 and _status(number) == "waiting"


def test_a_pass_with_no_live_list_fills_no_count(world):
    number = _save_during_turn()

    service.reconcile(force=True)

    assert _count() is None and _status(number) == "waiting"


def test_a_prompt_used_during_the_turn_picks_up(world):
    number = _save_during_turn()
    world.session("mock-b", f"Continue (Ledger follow-up FU-{number})", _later(1))

    service.reconcile(_live("working"), force=True)

    assert _status(number) == "done" and _pickups(number) == [("prompt", "mock-b")]


def test_a_reopen_during_the_turn_records_no_count_and_only_a_later_message_picks_up(world):
    number = _save_during_turn()
    service.mark_done(number)
    service.reopen(number)
    world.message("mock-a", "the rest of the turn")

    service.reconcile(_live("your-turn"), force=True)
    service.reconcile(_live("your-turn"), force=True)
    assert _status(number) == "waiting"

    world.message("mock-a")
    service.reconcile(_live("your-turn"), force=True)

    assert _status(number) == "done"


def test_an_undo_during_the_turn_puts_no_count_in(world):
    number = _save_during_turn()
    action = service.mark_done(number)["action_id"]

    service.undo(number, action)

    assert [e["message_count"] for e in store.list_events([number])[number]] == [None, None]
    assert _count() is None
