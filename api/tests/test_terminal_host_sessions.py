"""The session manager on a fake SDK client: start, resume, limit, ids, `/clear`, replay, end, purge."""

from __future__ import annotations

import asyncio
import json
import logging
import time
from datetime import timedelta

import pytest
from claude_agent_sdk import CLIConnectionError, ProcessError

from app.core.terminal_host import TASK_OUTPUT_MAX_BYTES, TASK_PROGRESS_MAX_LINES
from app.terminal_host import sessions
from app.terminal_host.sessions import (
    CRASH_SUMMARY_MAX,
    GUARD_ROOT_ENV,
    PORTAL_SESSION_ENV,
    BadStartError,
    ExitEvent,
    FolderMissingError,
    InputFailedError,
    SessionEndedError,
    SessionLimitError,
    SessionManager,
    SessionNotFoundError,
    SessionTarget,
    SpawnFailedError,
    TaskNotActiveError,
    TaskNotFoundError,
    scrub_parent_session_markers,
)
from terminal_host_fakes import (
    FakeClock,
    FakeKiller,
    FakeSdkFactory,
    agent_tool_use_message,
    init_message,
    pid_of,
    reset_message,
    result_message,
    task_notification_message,
    task_progress_message,
    task_started_message,
    task_updated_message,
    text_message,
    tool_result_message,
    tool_use_message,
)

from claude_agent_sdk import ClaudeSDKError  # noqa: E402
from log_events import events, named

TARGET = SessionTarget(target_id="t1", path="C:\\repo\\wt", guard_root="C:\\repo", label="repo wt")
REAL_TARGET = TARGET
RESUME_ID = "0f6c1c2e-1d3b-4a8e-9c55-2b7f4e5a9d10"
CLAUDE_ID = "6a5d1f0e-3c2b-4b7a-8d19-0e4f5a6b7c8d"
NEW_CLAUDE_ID = "b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e"


@pytest.fixture(autouse=True)
def existing_folder(tmp_path_factory, monkeypatch):
    """The sessions check their folder, so the shared target points at a folder that exists."""
    folder = tmp_path_factory.mktemp("jdoe_wt")
    monkeypatch.setitem(globals(), "TARGET", SessionTarget("t1", str(folder), str(folder.parent), "repo wt"))


@pytest.fixture
def factory():
    fake = FakeSdkFactory()
    yield fake
    fake.finish_all()


def make_manager(factory, tmp_path, clock=None, killer=None, **kwargs):
    return SessionManager(
        killer or FakeKiller(),
        tmp_path,
        client_factory=factory,
        clock=clock or FakeClock(),
        python="C:\\venv\\python.exe",
        pid_of=pid_of,
        **{"exit_grace": 0.05, **kwargs},
    )


async def settle():
    for _ in range(5):
        await asyncio.sleep(0.02)


def drain(viewer) -> list:
    items = []
    while not viewer.queue.empty():
        items.append(viewer.queue.get_nowait())
    return items


def frame_types(frames) -> list[str]:
    return [f["type"] if isinstance(f, dict) else "exit" for f in frames]


# ------------------------------------------------------------------ start and resume


@pytest.mark.parametrize("mode", ["default", "acceptEdits", "plan", "bypassPermissions"])
def test_start_sets_the_permission_mode_on_the_sdk_options_and_the_session(factory, tmp_path, mode):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local", permission_mode=mode)

        assert factory.clients[0].options.permission_mode == mode
        assert factory.clients[0].options.extra_args == {"allow-dangerously-skip-permissions": None}
        assert record["permission_mode"] == mode

    asyncio.run(scenario())


def test_start_without_a_permission_mode_begins_in_default(factory, tmp_path):
    async def scenario():
        record = await make_manager(factory, tmp_path).start(TARGET, "local")

        assert factory.clients[0].options.permission_mode == "default"
        assert record["permission_mode"] == "default"

    asyncio.run(scenario())


def test_start_new_builds_the_sdk_options_from_the_design(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")

        client = factory.clients[0]
        options = client.options
        settings = tmp_path / "terminals" / f"{record['id']}.settings.json"
        assert client.connected
        assert options.cwd == TARGET.path
        assert options.setting_sources == ["user", "project", "local"]
        assert options.settings == str(settings)
        assert options.resume is None and options.fork_session is False
        assert options.env[PORTAL_SESSION_ENV] == "1"
        assert options.env[GUARD_ROOT_ENV] == TARGET.guard_root
        assert options.can_use_tool is None  # wired by task 4.4
        assert options.extra_args == {"allow-dangerously-skip-permissions": None}
        assert record["status"] == "running" and record["started_by"] == "local"
        assert record["cwd"] == TARGET.path and record["guard_root"] == TARGET.guard_root
        assert record["claude_session_id"] is None  # known once the init message arrives

        hook = json.loads(settings.read_text(encoding="utf-8"))["hooks"]["PreToolUse"][0]
        assert hook["matcher"] == "Read|Edit|Write|MultiEdit|NotebookEdit|Glob|Grep|Bash|PowerShell"
        command = hook["hooks"][0]["command"]
        assert command.startswith('"C:\\venv\\python.exe" -I "') and command.endswith('terminal_guard.py"')

    asyncio.run(scenario())


def test_resume_by_id_passes_resume_without_forking_and_knows_the_id_at_once(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local", mode="resume", resume_id=RESUME_ID)

        options = factory.clients[0].options
        assert options.resume == RESUME_ID and options.fork_session is False
        assert options.env[GUARD_ROOT_ENV] == TARGET.guard_root
        assert record["claude_session_id"] == RESUME_ID
        assert record["id"] != RESUME_ID  # the portal id is separate from Claude's

    asyncio.run(scenario())


def test_a_bad_mode_or_resume_id_starts_nothing(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        bad_starts = (
            {"mode": "fork"},
            {"mode": "continue"},
            {"mode": "resume"},
            {"mode": "resume", "resume_id": "not-a-uuid"},
            {"mode": "resume", "resume_id": "--dangerously-skip-permissions"},
            {"mode": "new", "resume_id": RESUME_ID},
        )
        for kwargs in bad_starts:
            with pytest.raises(BadStartError):
                await manager.start(TARGET, "local", **kwargs)
        assert factory.clients == []
        assert not (tmp_path / "terminals").exists() or list((tmp_path / "terminals").iterdir()) == []

    asyncio.run(scenario())


def test_the_start_is_refused_when_the_running_count_reaches_max_running(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        ids = [(await manager.start(TARGET, "local", max_running=2))["id"] for _ in range(2)]
        with pytest.raises(SessionLimitError):
            await manager.start(TARGET, "local", max_running=2)
        assert len(factory.clients) == 2

        await manager.end(ids[0])  # an ended session frees a slot
        await manager.start(TARGET, "local", max_running=2)
        assert len(factory.clients) == 3

    asyncio.run(scenario())


def test_the_limit_in_the_request_wins_over_the_default(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path, max_running=1)
        await manager.start(TARGET, "local", max_running=3)
        await manager.start(TARGET, "local", max_running=3)
        with pytest.raises(SessionLimitError):
            await manager.start(TARGET, "local")  # no limit given: the default of 1 applies

    asyncio.run(scenario())


def test_concurrent_starts_cannot_both_pass_the_limit_check(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        results = await asyncio.gather(
            manager.start(TARGET, "local", max_running=1),
            manager.start(TARGET, "local", max_running=1),
            return_exceptions=True,
        )
        assert sum(isinstance(r, SessionLimitError) for r in results) == 1
        assert len(factory.clients) == 1

    asyncio.run(scenario())


def test_failed_connect_is_a_spawn_failure_and_leaves_no_settings_file(factory, tmp_path):
    async def scenario():
        factory.connect_error = CLIConnectionError("claude not found")
        manager = make_manager(factory, tmp_path)
        with pytest.raises(SpawnFailedError, match="claude not found"):
            await manager.start(TARGET, "local")
        assert list((tmp_path / "terminals").iterdir()) == []
        assert manager.list_sessions() == []

    asyncio.run(scenario())


def test_session_ids_are_fresh_uuids(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        first = (await manager.start(TARGET, "local"))["id"]
        second = (await manager.start(TARGET, "dev-1"))["id"]
        assert first != second and len(first) == 36
        assert manager.list_sessions()[1]["started_by"] == "dev-1"

    asyncio.run(scenario())


def test_the_can_use_tool_factory_is_the_hook_for_the_permission_callback(factory, tmp_path):
    async def scenario():
        async def decide(name, tool_input, context):
            raise AssertionError("not called in this test")

        seen = []
        manager = make_manager(factory, tmp_path, can_use_tool_factory=lambda session: seen.append(session) or decide)
        await manager.start(TARGET, "local")

        assert factory.clients[0].options.can_use_tool is decide
        assert seen[0].can_use_tool is decide

    asyncio.run(scenario())


def test_scrub_drops_the_markers_of_a_parent_claude_session_but_keeps_user_settings():
    environ = {
        "PATH": "x",
        "CLAUDECODE": "1",
        "claude_code_session_id": "abc",
        "CLAUDE_CODE_SUBAGENT_MODEL": "haiku",
    }
    scrub_parent_session_markers(environ)
    assert environ == {"PATH": "x", "CLAUDE_CODE_SUBAGENT_MODEL": "haiku"}


def test_scrub_drops_the_lineage_hooks_parent_id_so_a_terminal_session_is_not_a_child():
    environ = {"PATH": "x", "LEDGER_PARENT_SESSION": "mock-session-a"}
    scrub_parent_session_markers(environ)
    assert environ == {"PATH": "x"}


# ------------------------------------------------------------------ the Claude session id and /clear


def test_the_claude_session_id_comes_from_the_init_message(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        viewer = manager.attach(record["id"])

        factory.clients[0].feed(init_message(CLAUDE_ID, commands=("compact", "review"), mode="plan"))
        await settle()

        session = manager.get(record["id"])
        assert session.claude_session_id == CLAUDE_ID
        assert session.slash_commands == ["compact", "review"] and session.permission_mode == "plan"
        status = [f for f in drain(viewer) if f["type"] == "status"][-1]
        assert status == {
            "type": "status", "state": "idle", "claude_session_id": CLAUDE_ID,
            "permission_mode": "plan", "model": None, "worktree": None, "slash_commands": ["compact", "review"],
            "ended_by": None, "crash_tool": None, "folder_missing": False,
        }

    asyncio.run(scenario())


def test_the_model_comes_from_the_event_dicts_and_the_session_before_any_reply_is_null(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        viewer = manager.attach(record["id"])
        session = manager.get(record["id"])
        assert session.model is None and viewer.initial[0]["model"] is None

        factory.clients[0].feed(init_message(CLAUDE_ID, model="claude-opus-4-5"))
        await settle()
        assert session.model == "claude-opus-4-5"
        events_seen = [f["message"] for f in drain(viewer) if f["type"] == "event"]
        assert events_seen[0]["kind"] == "SystemMessage" and events_seen[0]["data"]["model"] == "claude-opus-4-5"

        factory.clients[0].feed(text_message("hi", CLAUDE_ID, model="claude-sonnet-4-5"))
        await settle()
        assert session.model == "claude-sonnet-4-5"
        frames = drain(viewer)
        reply = [f["message"] for f in frames if f["type"] == "event"][0]
        assert reply["kind"] == "AssistantMessage" and reply["model"] == "claude-sonnet-4-5"
        assert [f["model"] for f in frames if f["type"] == "status"] == ["claude-sonnet-4-5"]

    asyncio.run(scenario())


def test_the_record_and_the_status_frame_carry_the_model_and_the_worktree(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        target = SessionTarget(
            target_id="t2", path="C:\\repo\\.claude\\worktrees\\fix", guard_root="C:\\repo", label="repo fix",
            worktree="fix",
        )
        record = await manager.start(target, "local")
        assert record["model"] is None and record["worktree"] == "fix"
        assert manager.get(record["id"]).status_frame()["worktree"] == "fix"

        factory.clients[0].feed(init_message(CLAUDE_ID, model="claude-opus-4-5"))
        await settle()
        late = manager.attach(record["id"])
        assert late.initial[0]["model"] == "claude-opus-4-5" and late.initial[0]["worktree"] == "fix"
        assert manager.get(record["id"]).record()["model"] == "claude-opus-4-5"

    asyncio.run(scenario())


def test_the_record_carries_the_base_commit_and_absent_means_null(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        with_base = await manager.start(TARGET, "local", base_commit="c" * 40)
        without = await manager.start(TARGET, "local")
        assert with_base["base_commit"] == "c" * 40
        assert manager.get(with_base["id"]).record()["base_commit"] == "c" * 40
        assert without["base_commit"] is None

    asyncio.run(scenario())


@pytest.mark.parametrize("value", ["-x", "C" * 40, "c" * 41, "c" * 64 + "0", "", 5])
def test_a_base_commit_that_is_not_a_full_lowercase_hex_hash_is_dropped(factory, tmp_path, value):
    async def scenario():
        record = await make_manager(factory, tmp_path).start(TARGET, "local", base_commit=value)
        assert record["base_commit"] is None

    asyncio.run(scenario())


def test_a_sha256_base_commit_is_kept(factory, tmp_path):
    async def scenario():
        record = await make_manager(factory, tmp_path).start(TARGET, "local", base_commit="d" * 64)
        assert record["base_commit"] == "d" * 64

    asyncio.run(scenario())


def test_a_project_target_has_no_worktree_in_the_record(factory, tmp_path):
    async def scenario():
        record = await make_manager(factory, tmp_path).start(TARGET, "local")
        assert record["worktree"] is None

    asyncio.run(scenario())


def test_a_status_frame_is_sent_only_when_the_model_changes(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        viewer = manager.attach(record["id"])
        drain(viewer)

        factory.clients[0].feed(text_message("one", CLAUDE_ID, model="claude-opus-4-5"))
        await settle()
        assert frame_types(drain(viewer)).count("status") == 2  # the new model, then the session id
        factory.clients[0].feed(text_message("two", CLAUDE_ID, model="claude-opus-4-5"))
        await settle()
        assert "status" not in frame_types(drain(viewer))

    asyncio.run(scenario())


def test_a_subagent_reply_does_not_change_the_model_or_send_a_frame(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        session = manager.get(record["id"])
        viewer = manager.attach(record["id"])
        factory.clients[0].feed(text_message("top", CLAUDE_ID, model="claude-opus-4-5"))
        await settle()
        drain(viewer)

        factory.clients[0].feed(text_message("sub", CLAUDE_ID, model="claude-haiku-4-5", parent_tool_use_id="toolu_1"))
        await settle()
        assert session.model == "claude-opus-4-5"
        assert "status" not in frame_types(drain(viewer))

    asyncio.run(scenario())


def test_a_synthetic_message_does_not_change_the_model_or_send_a_frame(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        session = manager.get(record["id"])
        viewer = manager.attach(record["id"])
        factory.clients[0].feed(text_message("top", CLAUDE_ID, model="claude-opus-4-5"))
        await settle()
        drain(viewer)

        factory.clients[0].feed(text_message("note", CLAUDE_ID, model="<synthetic>"))
        await settle()
        assert session.model == "claude-opus-4-5"
        assert "status" not in frame_types(drain(viewer))

    asyncio.run(scenario())


def test_a_top_level_reply_still_updates_the_model_after_ignored_ones(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        session = manager.get(record["id"])
        factory.clients[0].feed(text_message("sub", CLAUDE_ID, model="claude-haiku-4-5", parent_tool_use_id="toolu_1"))
        factory.clients[0].feed(text_message("note", CLAUDE_ID, model="<synthetic>"))
        await settle()
        assert session.model is None

        factory.clients[0].feed(text_message("top", CLAUDE_ID, model="claude-sonnet-4-5"))
        await settle()
        assert session.model == "claude-sonnet-4-5"

    asyncio.run(scenario())


def test_status_has_the_slash_commands_and_default_mode_before_the_first_turn(factory, tmp_path):
    async def scenario():
        factory.server_info = {"commands": [{"name": "compact", "description": "x"}, {"name": "/review"}]}
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")

        status = manager.attach(record["id"]).initial[0]
        assert status["slash_commands"] == ["compact", "review"]
        assert status["permission_mode"] == "default"

        factory.clients[0].feed(init_message(CLAUDE_ID, commands=("compact", "init"), mode="plan"))
        await settle()
        session = manager.get(record["id"])
        assert session.slash_commands == ["compact", "init"] and session.permission_mode == "plan"

    asyncio.run(scenario())


def test_status_takes_the_mode_the_server_info_reports(factory, tmp_path):
    async def scenario():
        # The CLI's initialize answer names the mode `current_permission_mode` (seen in a real run).
        factory.server_info = {"commands": [], "current_permission_mode": "acceptEdits"}
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")

        assert manager.get(record["id"]).permission_mode == "acceptEdits"

    asyncio.run(scenario())


def test_a_start_still_works_when_the_server_info_is_missing_or_fails(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")  # the fake answers None
        assert manager.get(record["id"]).slash_commands == []

        factory.server_info_error = ClaudeSDKError("not ready")
        failing = await manager.start(TARGET, "local")
        session = manager.get(failing["id"])
        assert session.slash_commands == [] and session.permission_mode == "default"

    asyncio.run(scenario())


def test_clear_follows_the_reset_to_the_new_id_and_sends_cleared_in_the_same_session(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        client = factory.clients[0]
        client.feed(init_message(CLAUDE_ID))
        client.feed(text_message("old turn", CLAUDE_ID))
        await settle()
        viewer = manager.attach(record["id"])
        drain(viewer)

        client.feed(reset_message(CLAUDE_ID))
        await settle()
        assert manager.get(record["id"]).claude_session_id == CLAUDE_ID  # the new id is not known yet
        assert "cleared" not in frame_types(drain(viewer))

        client.feed(init_message(NEW_CLAUDE_ID))
        await settle()

        frames = drain(viewer)
        assert {"type": "cleared", "claude_session_id": NEW_CLAUDE_ID} in frames
        session = manager.get(record["id"])
        assert session.id == record["id"] and session.claude_session_id == NEW_CLAUDE_ID
        assert manager.list_sessions()[0]["claude_session_id"] == NEW_CLAUDE_ID
        # the old conversation's events are gone from the replay of a later viewer
        later = manager.attach(record["id"])
        kinds = [f["message"]["kind"] for f in later.initial if f["type"] == "event"]
        assert "AssistantMessage" not in kinds

    asyncio.run(scenario())


def test_compact_keeps_the_id_and_sends_no_cleared(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        viewer = manager.attach(record["id"])
        client = factory.clients[0]
        client.feed(init_message(CLAUDE_ID))
        client.feed(init_message(CLAUDE_ID))
        await settle()

        assert "cleared" not in frame_types(drain(viewer))
        assert manager.get(record["id"]).claude_session_id == CLAUDE_ID

    asyncio.run(scenario())


# ------------------------------------------------------------------ events, replay, state


def test_events_carry_a_growing_seq_the_message_as_a_dict_and_its_kind(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        viewer = manager.attach(record["id"])
        factory.clients[0].feed(text_message("hello", CLAUDE_ID))
        factory.clients[0].feed(result_message(CLAUDE_ID))
        await settle()

        events = [f for f in drain(viewer) if f["type"] == "event"]
        assert [e["seq"] for e in events] == [1, 2]
        assert events[0]["message"]["kind"] == "AssistantMessage"
        assert events[0]["message"]["content"][0]["text"] == "hello"
        assert events[1]["message"]["kind"] == "ResultMessage"
        json.dumps(events)  # every frame is plain JSON

    asyncio.run(scenario())


def test_a_new_viewer_gets_the_status_then_only_the_events_since_the_last_result(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        client = factory.clients[0]
        client.feed(text_message("turn one", CLAUDE_ID))
        client.feed(result_message(CLAUDE_ID))
        client.feed(text_message("turn two a", CLAUDE_ID))
        client.feed(text_message("turn two b", CLAUDE_ID))
        await settle()

        viewer = manager.attach(record["id"])

        assert frame_types(viewer.initial) == ["status", "tasks", "event", "event"]
        texts = [f["message"]["content"][0]["text"] for f in viewer.initial[2:]]
        assert texts == ["turn two a", "turn two b"]
        assert [f["seq"] for f in viewer.initial[2:]] == [3, 4]

    asyncio.run(scenario())


def test_state_is_busy_after_a_send_and_idle_after_the_result(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        session = manager.get(record["id"])
        viewer = manager.attach(record["id"])

        await session.send("do it")
        assert factory.clients[0].queries == ["do it"]
        assert session.state == "busy"
        factory.clients[0].feed(result_message(CLAUDE_ID))
        await settle()

        assert session.state == "idle"
        states = [f["state"] for f in drain(viewer) if f["type"] == "status"]
        assert states[0] == "busy" and states[-1] == "idle"

    asyncio.run(scenario())


def test_a_retry_while_the_first_send_is_in_flight_calls_the_sdk_once(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        session = manager.get(record["id"])
        client = factory.clients[0]
        gate, calls = asyncio.Event(), []

        async def slow_query(text):
            calls.append(text)
            await gate.wait()

        client.query = slow_query
        first = asyncio.create_task(session.send("hi", "m1"))
        await settle()
        retry = asyncio.create_task(session.send("hi", "m1"))
        await settle()
        assert not retry.done()

        gate.set()
        await asyncio.gather(first, retry)

        assert calls == ["hi"]
        await session.send("hi", "m1")  # now remembered
        assert calls == ["hi"]

    asyncio.run(scenario())


def test_a_retry_while_the_first_send_is_in_flight_shares_its_failure(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        session = manager.get(record["id"])
        gate, calls = asyncio.Event(), []

        async def failing_query(text):
            calls.append(text)
            await gate.wait()
            raise CLIConnectionError("pipe closed")

        factory.clients[0].query = failing_query
        first = asyncio.create_task(session.send("hi", "m1"))
        await settle()
        retry = asyncio.create_task(session.send("hi", "m1"))
        await settle()

        gate.set()
        results = await asyncio.gather(first, retry, return_exceptions=True)

        assert all(isinstance(result, InputFailedError) for result in results)
        assert calls == ["hi"]

    asyncio.run(scenario())


def test_a_retry_after_a_failed_send_calls_the_sdk_again(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        session = manager.get(record["id"])
        client = factory.clients[0]
        client.refuse_input = CLIConnectionError("pipe closed")
        with pytest.raises(InputFailedError):
            await session.send("hi", "m1")

        client.refuse_input = None
        await session.send("hi", "m1")

        assert client.queries == ["hi"]

    asyncio.run(scenario())


def test_two_viewers_both_see_live_events_and_are_counted(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        first, second = manager.attach(record["id"]), manager.attach(record["id"])
        factory.clients[0].feed(text_message("live", CLAUDE_ID))
        await settle()

        assert manager.list_sessions()[0]["viewers"] == 2
        for viewer in (first, second):
            assert "event" in frame_types(drain(viewer))
        first.close()
        assert manager.list_sessions()[0]["viewers"] == 1

    asyncio.run(scenario())


def test_set_mode_reaches_the_client_and_the_mode_is_broadcast(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        session = manager.get(record["id"])
        viewer = manager.attach(record["id"])

        await session.set_mode("acceptEdits")

        client = factory.clients[0]
        assert client.interrupts == 0 and client.modes == ["acceptEdits"]
        assert drain(viewer)[-1]["permission_mode"] == "acceptEdits"

    asyncio.run(scenario())


def test_input_after_the_session_ended_is_refused(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        await manager.end(record["id"])
        with pytest.raises(SessionEndedError):
            await manager.get(record["id"]).send("late")

    asyncio.run(scenario())


# ------------------------------------------------------------------ end, exit, purge


def test_end_interrupts_then_disconnects_and_does_not_kill_when_it_stops(factory, tmp_path):
    async def scenario():
        killer = FakeKiller()
        manager = make_manager(factory, tmp_path, killer=killer)
        record = await manager.start(TARGET, "local")

        ended = await manager.end(record["id"])

        client = factory.clients[0]
        assert client.interrupts == 1 and client.disconnected
        assert ended["status"] == "exited" and ended["exit_code"] == 0
        assert killer.killed == []

    asyncio.run(scenario())


def test_end_stops_the_process_tree_when_the_client_does_not_let_go(factory, tmp_path):
    async def scenario():
        killer = FakeKiller()
        manager = make_manager(factory, tmp_path, killer=killer)
        record = await manager.start(TARGET, "local")
        factory.clients[0].stuck = True

        ended = await manager.end(record["id"])

        assert killer.killed == [factory.clients[0].pid]
        assert ended["status"] == "exited"

    asyncio.run(scenario())


def test_end_stops_the_whole_process_tree_after_the_grace_time(factory, tmp_path):
    async def scenario():
        killer = FakeKiller({1000: [2000, 2001], 2000: [3000]})  # claude, two children, a grandchild
        manager = make_manager(factory, tmp_path, killer=killer, exit_grace=0.1)
        record = await manager.start(TARGET, "local")
        factory.clients[0].stuck = True
        began = time.monotonic()

        ended = await manager.end(record["id"])

        assert time.monotonic() - began >= 0.1  # it waited the grace time before it killed
        assert killer.dead == {1000, 2000, 2001, 3000}
        assert ended["status"] == "exited"

    asyncio.run(scenario())


def test_a_tree_that_refuses_to_stop_is_logged_and_does_not_block_the_end(factory, tmp_path, logged):
    async def scenario():
        killer = FakeKiller()
        killer.error = OSError("access denied")
        manager = make_manager(factory, tmp_path, killer=killer)
        record = await manager.start(TARGET, "local")
        factory.clients[0].stuck = True

        ended = await asyncio.wait_for(manager.end(record["id"]), 2)

        assert ended["status"] == "exited" and killer.killed == [1000]
        assert [e for e in events(logged) if e[0] == "terminal.kill_failed"] == [
            ("terminal.kill_failed", "WARNING", {"session": record["id"], "pid": 1000, "error_type": "OSError"})
        ]
        assert "access denied" not in json.dumps(logged)

    asyncio.run(scenario())


def write_registry_file(folder, pid: int, recorded_pid: int):
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{pid}.json"
    path.write_text(json.dumps({"pid": recorded_pid, "sessionId": CLAUDE_ID}), encoding="utf-8")
    return path


def test_death_mid_turn_exits_with_an_error_and_removes_the_matching_registry_file(factory, tmp_path):
    async def scenario():
        registry = tmp_path / "registry"
        manager = make_manager(factory, tmp_path, registry_dir=registry, pid_alive=lambda pid: False)
        record = await manager.start(TARGET, "local")
        session = manager.get(record["id"])
        viewer = manager.attach(record["id"])
        await session.send("work")
        stale = write_registry_file(registry, 1000, 1000)
        other = write_registry_file(registry, 1234, 1234)  # another session's file stays

        factory.clients[0].crash(ProcessError("killed", exit_code=137))
        await settle()

        listed = manager.list_sessions()[0]
        assert listed["status"] == "exited" and listed["exit_code"] == 137
        assert isinstance(drain(viewer)[-1], ExitEvent)
        assert not stale.exists() and other.exists()

    asyncio.run(scenario())


def test_death_without_an_exit_code_still_counts_as_an_error(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        factory.clients[0].crash(CLIConnectionError("pipe closed"))
        await settle()
        assert manager.list_sessions()[0]["exit_code"] == 1

    asyncio.run(scenario())


def test_a_registry_file_with_another_pid_inside_is_left_alone(factory, tmp_path):
    async def scenario():
        registry = tmp_path / "registry"
        manager = make_manager(factory, tmp_path, registry_dir=registry, pid_alive=lambda pid: False)
        await manager.start(TARGET, "local")
        reused = write_registry_file(registry, 1000, 4242)  # the file name matches, its `pid` does not

        factory.clients[0].crash(ProcessError("died", exit_code=1))
        await settle()

        assert reused.exists()

    asyncio.run(scenario())


def test_a_registry_file_of_a_pid_that_is_still_alive_is_left_alone(factory, tmp_path):
    async def scenario():
        registry = tmp_path / "registry"
        manager = make_manager(factory, tmp_path, registry_dir=registry, pid_alive=lambda pid: True)
        await manager.start(TARGET, "local")
        live = write_registry_file(registry, 1000, 1000)

        factory.clients[0].crash(ProcessError("died", exit_code=1))
        await settle()

        assert live.exists()

    asyncio.run(scenario())


def test_a_missing_or_unreadable_registry_file_is_not_an_error(factory, tmp_path):
    async def scenario():
        registry = tmp_path / "registry"
        registry.mkdir()
        (registry / "1001.json").write_text("not json", encoding="utf-8")
        manager = make_manager(factory, tmp_path, registry_dir=registry, pid_alive=lambda pid: False)
        await manager.start(TARGET, "local")  # pid 1000: no file
        await manager.start(TARGET, "local")  # pid 1001: a broken file

        factory.clients[0].crash(ProcessError("died", exit_code=1))
        factory.clients[1].crash(ProcessError("died", exit_code=1))
        await settle()

        assert [s["status"] for s in manager.list_sessions()] == ["exited", "exited"]
        assert (registry / "1001.json").exists()

    asyncio.run(scenario())


def test_a_killed_process_tree_also_loses_its_stale_registry_file(factory, tmp_path):
    async def scenario():
        registry = tmp_path / "registry"
        manager = make_manager(factory, tmp_path, registry_dir=registry, pid_alive=lambda pid: False)
        record = await manager.start(TARGET, "local")
        factory.clients[0].stuck = True
        stale = write_registry_file(registry, 1000, 1000)

        await manager.end(record["id"])

        assert not stale.exists()

    asyncio.run(scenario())


def test_death_cancels_the_held_permission_requests(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        session = manager.get(record["id"])
        cancelled = []
        session.cancel_decisions = lambda: cancelled.append(session.id)

        factory.clients[0].crash(ProcessError("died", exit_code=1))
        await settle()

        assert cancelled == [session.id]

    asyncio.run(scenario())


def test_ending_the_session_cancels_the_held_permission_requests(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        session = manager.get(record["id"])
        cancelled = []
        session.cancel_decisions = lambda: cancelled.append(session.id)

        await manager.end(record["id"])

        assert cancelled == [session.id]

    asyncio.run(scenario())


def test_session_has_no_interrupt_method(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")

        assert not hasattr(manager.get(record["id"]), "interrupt")

    asyncio.run(scenario())


# ------------------------------------------------------------------ how a session ended


def test_ended_by_is_user_after_end_and_empty_before_exit(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        assert record["ended_by"] is None and record["crash_tool"] is None

        ended = await manager.end(record["id"])

        assert ended["ended_by"] == "user" and ended["crash_tool"] is None

    asyncio.run(scenario())


def test_ended_by_is_crash_for_a_nonzero_exit_code(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")

        factory.clients[0].crash(ProcessError("died", exit_code=3))
        await settle()

        assert manager.list_sessions()[0]["ended_by"] == "crash"

    asyncio.run(scenario())


def test_a_missing_exit_code_counts_as_a_crash(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        await manager.start(TARGET, "local")

        factory.clients[0].crash(CLIConnectionError("pipe closed"))  # no exit_code on the error
        await settle()

        listed = manager.list_sessions()[0]
        assert listed["exit_code"] == 1 and listed["ended_by"] == "crash"

    asyncio.run(scenario())


def test_ended_by_is_empty_when_the_process_closes_on_its_own_with_code_0(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        await manager.start(TARGET, "local")

        factory.clients[0].finish()
        await settle()

        listed = manager.list_sessions()[0]
        assert listed["status"] == "exited" and listed["exit_code"] == 0
        assert listed["ended_by"] is None and listed["crash_tool"] is None

    asyncio.run(scenario())


def test_the_user_end_wins_when_the_process_dies_during_it(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        manager.get(record["id"]).ending = True

        factory.clients[0].crash(ProcessError("died", exit_code=3))
        await settle()

        assert manager.list_sessions()[0]["ended_by"] == "user"

    asyncio.run(scenario())


def test_a_crash_records_the_last_tool_without_a_result_with_its_bash_command_cut(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        await manager.start(TARGET, "local")
        client = factory.clients[0]
        client.feed(tool_use_message("tu-1", "Read", {"file_path": "a.py"}, CLAUDE_ID))
        client.feed(tool_result_message("tu-1"))
        client.feed(tool_use_message("tu-2", "Bash", {"command": "x" * (CRASH_SUMMARY_MAX + 20)}, CLAUDE_ID))

        client.crash(ProcessError("died", exit_code=1))
        await settle()

        crash_tool = manager.list_sessions()[0]["crash_tool"]
        assert crash_tool == {"tool_use_id": "tu-2", "name": "Bash", "summary": "x" * CRASH_SUMMARY_MAX}

    asyncio.run(scenario())


def test_the_summary_of_a_tool_other_than_bash_is_its_name(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        await manager.start(TARGET, "local")
        factory.clients[0].feed(tool_use_message("tu-1", "Edit", {"file_path": "secret.py"}, CLAUDE_ID))

        factory.clients[0].crash(ProcessError("died", exit_code=1))
        await settle()

        assert manager.list_sessions()[0]["crash_tool"] == {"tool_use_id": "tu-1", "name": "Edit", "summary": "Edit"}

    asyncio.run(scenario())


def test_a_crash_with_every_tool_answered_or_none_run_records_no_tool(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        await manager.start(TARGET, "local")
        client = factory.clients[0]
        client.feed(tool_use_message("tu-1", "Bash", {"command": "ls"}, CLAUDE_ID))
        client.feed(tool_result_message("tu-1"))

        client.crash(ProcessError("died", exit_code=1))
        await settle()

        assert manager.list_sessions()[0]["crash_tool"] is None

    asyncio.run(scenario())


def test_a_late_viewers_first_status_frame_and_exit_event_carry_how_it_ended(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        factory.clients[0].feed(tool_use_message("tu-1", "Bash", {"command": "make"}, CLAUDE_ID))
        factory.clients[0].crash(ProcessError("died", exit_code=2))
        await settle()

        viewer = manager.attach(record["id"])
        wanted = {"tool_use_id": "tu-1", "name": "Bash", "summary": "make"}

        assert viewer.initial[0]["ended_by"] == "crash" and viewer.initial[0]["crash_tool"] == wanted
        exit_event = drain(viewer)[-1]
        assert isinstance(exit_event, ExitEvent)
        assert exit_event.ended_by == "crash" and exit_event.crash_tool == wanted

    asyncio.run(scenario())


def test_the_crashed_tool_is_never_logged(factory, tmp_path, logged):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        await manager.start(TARGET, "local")
        factory.clients[0].feed(tool_use_message("tu-1", "Bash", {"command": "distinctive-command"}, CLAUDE_ID))
        factory.clients[0].crash(ProcessError("died", exit_code=2))
        await settle()

    asyncio.run(scenario())

    assert "distinctive-command" not in json.dumps(logged)


def test_a_process_that_dies_on_its_own_is_marked_exited_with_its_exit_code(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        viewer = manager.attach(record["id"])

        factory.clients[0].crash(ProcessError("died", exit_code=3))
        await settle()

        listed = manager.list_sessions()[0]
        assert listed["status"] == "exited" and listed["exit_code"] == 3 and listed["ended_at"]
        assert isinstance(drain(viewer)[-1], ExitEvent)

    asyncio.run(scenario())


def test_attaching_to_an_exited_session_gives_the_status_then_the_exit(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        factory.clients[0].finish()
        await settle()

        viewer = manager.attach(record["id"])

        assert viewer.initial[0]["state"] == "exited"
        exit_event = viewer.queue.get_nowait()
        assert isinstance(exit_event, ExitEvent) and exit_event.ended_at

    asyncio.run(scenario())


def test_exited_sessions_and_their_settings_are_purged_after_ten_minutes(factory, tmp_path):
    async def scenario():
        clock = FakeClock()
        manager = make_manager(factory, tmp_path, clock=clock)
        session_id = (await manager.start(TARGET, "local"))["id"]
        await manager.end(session_id)
        settings = tmp_path / "terminals" / f"{session_id}.settings.json"

        clock.advance(minutes=9, seconds=59)
        assert len(manager.list_sessions()) == 1 and settings.exists()
        clock.advance(seconds=2)
        assert manager.list_sessions() == [] and not settings.exists()
        with pytest.raises(SessionNotFoundError):
            manager.attach(session_id)

    asyncio.run(scenario())


def test_host_is_idle_ten_minutes_after_its_last_session_is_gone(factory, tmp_path):
    async def scenario():
        clock = FakeClock()
        manager = make_manager(factory, tmp_path, clock=clock)
        session_id = (await manager.start(TARGET, "local"))["id"]
        clock.advance(minutes=30)
        assert not manager.idle_expired()  # a running session keeps the host alive

        await manager.end(session_id)
        clock.advance(minutes=10, seconds=1)  # purged now
        assert not manager.idle_expired()  # the idle period starts at the purge
        clock.advance(minutes=10)
        assert manager.idle_expired()

    asyncio.run(scenario())


def test_a_host_that_never_had_a_session_goes_idle_too(factory, tmp_path):
    async def scenario():
        clock = FakeClock()
        manager = make_manager(factory, tmp_path, clock=clock)
        clock.advance(minutes=9)
        assert not manager.idle_expired()
        clock.advance(minutes=2)
        assert manager.idle_expired()

    asyncio.run(scenario())


def test_default_timings_are_ten_minutes_and_four_sessions():
    from app.core import terminal_host as consts

    assert consts.MAX_RUNNING_SESSIONS == 4
    assert timedelta(seconds=consts.EXITED_RETENTION_SECONDS) == timedelta(minutes=10)
    assert timedelta(seconds=consts.IDLE_EXIT_SECONDS) == timedelta(minutes=10)
    assert consts.MAX_MESSAGE_BYTES == 100 * 1024


# ------------------------------------------------------------------ logging


def test_a_kill_after_the_grace_period_logs_exit_timeout_with_the_session_at_warning(factory, tmp_path, logged):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        factory.clients[0].stuck = True
        await manager.end(record["id"])
        return record["id"]

    session_id = asyncio.run(scenario())

    assert [e for e in events(logged) if e[0] == "terminal.exit_timeout"] == [
        ("terminal.exit_timeout", "WARNING", {"session": session_id, "action": "kill_tree"})
    ]


def test_a_session_that_stops_when_asked_logs_no_exit_timeout(factory, tmp_path, logged):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        await manager.end(record["id"])

    asyncio.run(scenario())

    assert named(logged, "terminal.exit_timeout") == []
    assert [e[0] for e in events(logged) if e[0] in ("terminal.session_started", "terminal.session_ended")] == [
        "terminal.session_started", "terminal.session_ended",
    ]


def test_input_the_client_refuses_logs_a_warning_with_the_error_type_and_not_the_input(factory, tmp_path, logged):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        factory.clients[0].refuse_input = CLIConnectionError("pipe closed, distinctive-typed-text")
        with pytest.raises(InputFailedError):
            await manager.get(record["id"]).send("distinctive-typed-text")
        return record["id"]

    session_id = asyncio.run(scenario())

    (failed,) = [e for e in events(logged) if e[0] == "terminal.input"]
    assert failed[1] == "WARNING"
    assert (failed[2]["op"], failed[2]["session"], failed[2]["result"]) == ("send", session_id, "failed")
    assert "distinctive-typed-text" not in json.dumps(logged)


def test_a_start_over_the_limit_logs_the_refusal_with_the_counts(factory, tmp_path, logged):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        for _ in range(4):
            await manager.start(TARGET, "local")
        with pytest.raises(SessionLimitError):
            await manager.start(TARGET, "local")

    asyncio.run(scenario())

    assert [e for e in events(logged) if e[0] == "terminal.start_refused"] == [
        ("terminal.start_refused", "INFO", {"result": "limit", "running": 4, "limit": 4})
    ]


def test_a_claude_that_cannot_start_logs_the_session_and_error_type_and_not_the_message(factory, tmp_path, logged):
    async def scenario():
        factory.connect_error = CLIConnectionError("no claude at /home/mock/secret")
        manager = make_manager(factory, tmp_path)
        with pytest.raises(SpawnFailedError):
            await manager.start(TARGET, "local")

    asyncio.run(scenario())

    (spawn_failed,) = [e for e in events(logged) if e[0] == "terminal.spawn_failed"]
    assert spawn_failed[1] == "WARNING" and spawn_failed[2]["error_type"] == "CLIConnectionError"
    assert "secret" not in json.dumps(logged)


def test_logs_name_the_ids_but_never_message_text(factory, tmp_path, logged):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local", mode="resume", resume_id=RESUME_ID)
        await manager.get(record["id"]).send("the secret prompt")
        factory.clients[0].feed(text_message("the secret answer", RESUME_ID))
        await settle()
        await manager.end(record["id"])
        return record["id"]

    portal_id = asyncio.run(scenario())

    started = named(logged, "terminal.session_started")[0]["attributes"]
    assert (started["session"], started["claude_session"], started["mode"]) == (portal_id, RESUME_ID, "resume")
    sent = [attributes for name, _, attributes in events(logged) if name == "terminal.input"]
    assert [(a["op"], a["result"]) for a in sent] == [("send", "ok")]
    assert "secret" not in json.dumps(logged)


# ------------------------------------------------------------------ background tasks


def tasks_frames(items) -> list[dict]:
    return [f for f in items if isinstance(f, dict) and f["type"] == "tasks"]


def test_a_viewer_gets_a_tasks_frame_with_an_empty_list_right_after_the_status(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")

        viewer = manager.attach(record["id"])

        assert frame_types(viewer.initial) == ["status", "tasks"]
        assert viewer.initial[1] == {"type": "tasks", "tasks": [], "omitted": 0}

    asyncio.run(scenario())


def test_a_viewer_gets_a_task_started_in_an_earlier_turn_before_the_turn_events(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        client = factory.clients[0]
        client.feed(task_started_message("t1", CLAUDE_ID, description="Watch the build"))
        client.feed(result_message(CLAUDE_ID))
        client.feed(text_message("turn two", CLAUDE_ID))
        await settle()

        viewer = manager.attach(record["id"])

        assert frame_types(viewer.initial) == ["status", "tasks", "event"]
        tasks = viewer.initial[1]["tasks"]
        assert [(t["id"], t["state"], t["description"]) for t in tasks] == [("t1", "running", "Watch the build")]

    asyncio.run(scenario())


def test_the_record_counts_running_and_waiting_tasks_and_ignores_finished_ones(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        assert record["task_count"] == 0
        client = factory.clients[0]
        client.feed(task_started_message("t1", CLAUDE_ID))
        client.feed(task_started_message("t2", CLAUDE_ID))
        client.feed(task_started_message("t3", CLAUDE_ID))
        client.feed(task_notification_message("t3", CLAUDE_ID, status="completed"))
        await settle()

        session = manager.get(record["id"])
        states = sorted(t["state"] for t in session.tasks_frame()["tasks"])
        assert states == ["done", "running", "running"]
        assert session.record()["task_count"] == 2

    asyncio.run(scenario())


def test_the_task_count_ignores_tasks_marked_unfinished(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        factory.clients[0].feed(task_started_message("t1", CLAUDE_ID))
        factory.clients[0].feed(task_started_message("t2", CLAUDE_ID))
        await settle()
        session = manager.get(record["id"])
        assert session.record()["task_count"] == 2

        session.task_book.mark_unfinished()

        assert session.status == "running"
        assert session.record()["task_count"] == 0

    asyncio.run(scenario())


def test_the_task_count_is_zero_after_the_session_ends(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        factory.clients[0].feed(task_started_message("t1", CLAUDE_ID))
        await settle()
        session = manager.get(record["id"])
        assert session.record()["task_count"] == 1

        await manager.end(record["id"])
        await settle()

        assert session.status != "running"
        assert session.record()["task_count"] == 0

    asyncio.run(scenario())


def test_a_tasks_frame_goes_to_attached_viewers_on_each_change(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        viewer = manager.attach(record["id"])
        drain(viewer)
        client = factory.clients[0]

        client.feed(task_started_message("t1", CLAUDE_ID))
        await settle()
        started = tasks_frames(drain(viewer))
        client.feed(task_notification_message("t1", CLAUDE_ID, status="completed"))
        await settle()
        ended = tasks_frames(drain(viewer))

        assert [t["state"] for f in started for t in f["tasks"]] == ["running"]
        assert [(t["state"], t["end_status"]) for f in ended for t in f["tasks"]] == [("done", "completed")]

    asyncio.run(scenario())


def test_a_progress_message_that_changes_nothing_sends_no_tasks_frame(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        client = factory.clients[0]
        client.feed(task_started_message("t1", CLAUDE_ID))
        client.feed(task_progress_message("t1", CLAUDE_ID, last_tool_name="Bash"))
        await settle()
        viewer = manager.attach(record["id"])
        drain(viewer)

        client.feed(task_progress_message("t1", CLAUDE_ID, last_tool_name="Bash"))
        await settle()

        assert frame_types(drain(viewer)) == ["event"]

    asyncio.run(scenario())


def test_an_agent_tool_call_names_the_task_it_starts(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        client = factory.clients[0]
        client.feed(agent_tool_use_message("call-1", CLAUDE_ID, subagent_type="mock-agent"))
        client.feed(task_started_message("t1", CLAUDE_ID, tool_use_id="call-1", task_type="local_agent"))
        await settle()

        viewer = manager.attach(record["id"])

        assert [t["name"] for t in viewer.initial[1]["tasks"]] == ["mock-agent"]

    asyncio.run(scenario())


def test_the_unfinished_tasks_frame_comes_before_the_exit_when_the_user_ends_the_session(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        factory.clients[0].feed(task_started_message("t1", CLAUDE_ID))
        await settle()
        viewer = manager.attach(record["id"])
        drain(viewer)

        await manager.end(record["id"])
        items = drain(viewer)

        assert frame_types(items) == ["status", "tasks", "exit"]
        assert [t["unfinished"] for t in items[1]["tasks"]] == [True]

    asyncio.run(scenario())


def test_the_unfinished_tasks_frame_comes_before_the_exit_when_the_session_crashes(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        record = await manager.start(TARGET, "local")
        factory.clients[0].feed(task_started_message("t1", CLAUDE_ID))
        await settle()
        viewer = manager.attach(record["id"])
        drain(viewer)

        factory.clients[0].crash(ProcessError("died", exit_code=3))
        await settle()
        items = drain(viewer)

        assert frame_types(items) == ["status", "tasks", "exit"]
        assert [t["unfinished"] for t in items[1]["tasks"]] == [True]

    asyncio.run(scenario())


# ------------------------------------------------------------------ ending a task and reading its output


async def session_with_task(factory, tmp_path, **notification):
    """A running session with a running task `t1`; with `notification` the task has also ended."""
    manager = make_manager(factory, tmp_path)
    record = await manager.start(TARGET, "local")
    client = factory.clients[0]
    client.feed(task_started_message("t1", CLAUDE_ID))
    if notification:
        client.feed(task_notification_message("t1", CLAUDE_ID, **notification))
    await settle()
    return manager, manager.get(record["id"]), client


def test_end_task_stops_a_running_task_and_leaves_it_running_until_the_sdk_says_so(factory, tmp_path):
    async def scenario():
        _, session, client = await session_with_task(factory, tmp_path)

        await session.end_task("t1")
        await settle()
        assert client.stopped_tasks == ["t1"]
        assert session.task_book.find("t1")["state"] == "running"

        client.feed(task_updated_message("t1", CLAUDE_ID, status="killed"))
        await settle()
        ended = session.task_book.find("t1")
        assert (ended["state"], ended["end_status"]) == ("done", "killed")

    asyncio.run(scenario())


def test_a_stopped_notification_alone_also_ends_the_task(factory, tmp_path):
    async def scenario():
        _, session, client = await session_with_task(factory, tmp_path)
        await session.end_task("t1")

        client.feed(task_notification_message("t1", CLAUDE_ID, status="stopped"))
        await settle()

        assert session.task_book.find("t1")["end_status"] == "stopped"

    asyncio.run(scenario())


def test_end_task_stops_a_waiting_task(factory, tmp_path):
    async def scenario():
        _, session, client = await session_with_task(factory, tmp_path)
        client.feed(task_updated_message("t1", CLAUDE_ID, status="paused"))
        await settle()

        await session.end_task("t1")

        assert client.stopped_tasks == ["t1"]

    asyncio.run(scenario())


def test_end_task_refuses_an_ended_task_and_an_unknown_one(factory, tmp_path):
    async def scenario():
        _, session, client = await session_with_task(factory, tmp_path, status="completed")

        with pytest.raises(TaskNotActiveError):
            await session.end_task("t1")
        with pytest.raises(TaskNotFoundError):
            await session.end_task("nope")
        assert client.stopped_tasks == []

    asyncio.run(scenario())


def test_end_task_after_the_session_ended_is_refused(factory, tmp_path):
    async def scenario():
        manager, session, client = await session_with_task(factory, tmp_path)
        await manager.end(session.id)

        with pytest.raises(SessionEndedError):
            await session.end_task("t1")
        assert client.stopped_tasks == []

    asyncio.run(scenario())


def test_end_task_the_sdk_refuses_is_an_input_error_and_logs_ids_and_not_the_error_text(factory, tmp_path, logged):
    async def scenario():
        _, session, client = await session_with_task(factory, tmp_path)
        client.refuse_input = CLIConnectionError("pipe closed, distinctive-sdk-text")
        with pytest.raises(InputFailedError):
            await session.end_task("t1")
        return session.id

    session_id = asyncio.run(scenario())

    (failed,) = [e for e in events(logged) if e[0] == "terminal.input"]
    assert failed[1] == "WARNING"
    assert (failed[2]["op"], failed[2]["session"], failed[2]["task"], failed[2]["result"]) == (
        "end_task", session_id, "t1", "failed",
    )
    assert "distinctive-sdk-text" not in json.dumps(logged)


def test_task_output_reads_the_output_file_of_a_finished_task(factory, tmp_path, logged):
    output = tmp_path / "t1.log"
    output.write_bytes(b"line one\nsecret-output-text\n")

    async def scenario():
        _, session, _ = await session_with_task(factory, tmp_path, output_file=str(output))
        return await session.task_output("t1")

    assert asyncio.run(scenario()) == {"text": "line one\nsecret-output-text\n", "truncated": False, "source": "file"}
    (read,) = [e for e in events(logged) if e[0] == "terminal.task_output"]
    assert (read[2]["task"], read[2]["source"]) == ("t1", "file")
    assert "secret-output-text" not in json.dumps(logged)


def test_task_output_keeps_only_the_newest_bytes_of_a_long_file(factory, tmp_path):
    output = tmp_path / "t1.log"
    output.write_bytes(b"old-" * 10 + b"x" * TASK_OUTPUT_MAX_BYTES + b"-newest")

    async def scenario():
        _, session, _ = await session_with_task(factory, tmp_path, output_file=str(output))
        return await session.task_output("t1")

    result = asyncio.run(scenario())

    assert result["truncated"] is True and result["source"] == "file"
    assert len(result["text"]) == TASK_OUTPUT_MAX_BYTES
    assert result["text"].endswith("x-newest") and "old-" not in result["text"]


def test_a_cut_that_splits_a_character_drops_the_broken_half(factory, tmp_path):
    output = tmp_path / "t1.log"
    output.write_bytes("é".encode("utf-8") * (TASK_OUTPUT_MAX_BYTES // 2 + 1))  # the cut lands inside a character

    async def scenario():
        _, session, _ = await session_with_task(factory, tmp_path, output_file=str(output))
        return await session.task_output("t1")

    result = asyncio.run(scenario())

    assert result["truncated"] is True and "�" not in result["text"]


def test_task_output_falls_back_to_progress_lines_for_a_running_task(factory, tmp_path):
    async def scenario():
        _, session, client = await session_with_task(factory, tmp_path)
        client.feed(task_progress_message("t1", CLAUDE_ID, description="Compiling", last_tool_name="Bash"))
        client.feed(task_progress_message("t1", CLAUDE_ID, description="Linking"))
        await settle()
        return await session.task_output("t1")

    assert asyncio.run(scenario()) == {"text": "Compiling (Bash)\nLinking", "truncated": False, "source": "progress"}


@pytest.mark.parametrize("file_state", ["missing", "empty", "blank", "directory"])
def test_task_output_falls_back_when_the_file_is_missing_empty_or_unreadable(factory, tmp_path, file_state):
    output = tmp_path / "t1.log"
    if file_state == "empty":
        output.write_text("", encoding="utf-8")
    elif file_state == "blank":
        output.write_text("  \n", encoding="utf-8")
    elif file_state == "directory":
        output.mkdir()

    async def scenario():
        _, session, client = await session_with_task(factory, tmp_path)
        client.feed(task_progress_message("t1", CLAUDE_ID, description="Compiling"))
        client.feed(task_notification_message("t1", CLAUDE_ID, summary="Build failed", output_file=str(output)))
        await settle()
        return await session.task_output("t1")

    assert asyncio.run(scenario()) == {"text": "Compiling\nBuild failed", "truncated": False, "source": "progress"}


def test_a_task_without_an_output_path_answers_from_progress_and_opens_no_file(factory, tmp_path, monkeypatch):
    opened = []
    monkeypatch.setattr("app.terminal_host.sessions._read_tail", lambda path, limit: opened.append(path))

    async def scenario():
        _, session, _ = await session_with_task(factory, tmp_path, output_file="", summary="error")
        return await session.task_output("t1")

    assert asyncio.run(scenario())["source"] == "progress"
    assert opened == []


def test_task_output_opens_only_the_path_the_sdk_gave_for_a_listed_task(factory, tmp_path, monkeypatch):
    listed, other = tmp_path / "listed.log", tmp_path / "other.log"
    listed.write_text("listed", encoding="utf-8")
    other.write_text("other", encoding="utf-8")
    opened = []
    real_read_tail = sessions._read_tail
    monkeypatch.setattr(sessions, "_read_tail", lambda path, limit: opened.append(path) or real_read_tail(path, limit))

    async def scenario():
        _, session, _ = await session_with_task(factory, tmp_path, output_file=str(listed))
        for unlisted in ("nope", str(other), "../other.log"):
            with pytest.raises(TaskNotFoundError):
                await session.task_output(unlisted)
        return await session.task_output("t1")

    assert asyncio.run(scenario())["text"] == "listed"
    assert opened == [listed]


def test_task_output_still_answers_after_the_session_ended(factory, tmp_path):
    output = tmp_path / "t1.log"
    output.write_text("done", encoding="utf-8")

    async def scenario():
        manager, session, _ = await session_with_task(factory, tmp_path, output_file=str(output))
        await manager.end(session.id)
        return await session.task_output("t1")

    assert asyncio.run(scenario())["text"] == "done"


def test_progress_lines_are_capped_per_task_keeping_the_newest(factory, tmp_path):
    async def scenario():
        _, session, client = await session_with_task(factory, tmp_path)
        for number in range(TASK_PROGRESS_MAX_LINES + 5):
            client.feed(task_progress_message("t1", CLAUDE_ID, description=f"step {number}"))
        await settle()
        return await session.task_output("t1")

    lines = asyncio.run(scenario())["text"].split("\n")

    assert len(lines) == TASK_PROGRESS_MAX_LINES
    assert lines[0] == "step 5" and lines[-1] == f"step {TASK_PROGRESS_MAX_LINES + 4}"


class _RecordingTransport:
    """The part of the SDK transport `query` uses: `write` records the line; nothing ever replies."""

    def __init__(self) -> None:
        self.lines: list[str] = []

    async def write(self, line: str) -> None:
        self.lines.append(line)


def test_the_real_sdk_query_of_a_string_writes_one_json_line_and_returns_without_a_reply():
    from claude_agent_sdk import ClaudeSDKClient

    transport = _RecordingTransport()
    client = ClaudeSDKClient(transport=transport)  # type: ignore[arg-type]
    # `connect` would run the CLI handshake; the host's acknowledgement relies only on what `query` does
    # once connected, so mark the client connected by hand.
    client._transport = transport  # type: ignore[assignment]
    client._query = object()

    asyncio.run(asyncio.wait_for(client.query("Mock message"), 1))

    assert len(transport.lines) == 1 and transport.lines[0].endswith("\n")
    written = json.loads(transport.lines[0])
    assert written["type"] == "user" and written["message"] == {"role": "user", "content": "Mock message"}


# ------------------------------------------------------------------ a missing folder


def folder_target(tmp_path, name="jdoe-wt"):
    folder = tmp_path / name
    folder.mkdir()
    return SessionTarget("t9", str(folder), str(tmp_path), "repo wt"), folder


def test_the_record_and_the_status_frame_say_the_folder_is_there_at_attach(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        target, _ = folder_target(tmp_path)
        record = await manager.start(target, "local")
        viewer = manager.attach(record["id"])
        assert viewer.initial[0]["folder_missing"] is False
        assert manager.get(record["id"]).record()["folder_missing"] is False

    asyncio.run(scenario())


def test_attach_flags_a_folder_that_is_already_gone(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        target, folder = folder_target(tmp_path)
        record = await manager.start(target, "local")
        folder.rmdir()
        viewer = manager.attach(record["id"])
        assert viewer.initial[0]["folder_missing"] is True
        assert manager.get(record["id"]).record()["folder_missing"] is True

    asyncio.run(scenario())


def test_a_tick_after_the_folder_is_removed_broadcasts_the_status_and_marks_tasks_unfinished(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        target, folder = folder_target(tmp_path)
        record = await manager.start(target, "local")
        session = manager.get(record["id"])
        factory.clients[0].feed(task_started_message("t1", CLAUDE_ID))
        factory.clients[0].feed(task_started_message("t2", CLAUDE_ID))
        factory.clients[0].feed(task_notification_message("t2", CLAUDE_ID, status="completed"))
        await settle()
        viewer = manager.attach(record["id"])
        drain(viewer)

        assert session.check_folder() is False  # nothing changed yet
        folder.rmdir()
        assert session.check_folder() is True
        assert session.check_folder() is False  # no second broadcast

        frames = drain(viewer)
        assert frame_types(frames) == ["status", "tasks"]
        assert frames[0]["folder_missing"] is True
        unfinished = {t["id"]: t["unfinished"] for t in frames[1]["tasks"]}
        assert unfinished == {"t1": True, "t2": False}  # the done task keeps its state

        factory.clients[0].feed(task_updated_message("t1", CLAUDE_ID, status="completed"))
        await settle()
        assert [t["unfinished"] for t in session.task_book.snapshot()[0] if t["id"] == "t1"] == [True]

    asyncio.run(scenario())


def test_a_running_session_keeps_the_flag_when_the_folder_comes_back(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        target, folder = folder_target(tmp_path)
        record = await manager.start(target, "local")
        session = manager.get(record["id"])
        folder.rmdir()
        session.check_folder()
        folder.mkdir()
        assert session.check_folder() is False
        assert session.folder_missing is True

    asyncio.run(scenario())


def test_an_exited_session_reads_the_folder_again_at_each_attach(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        target, folder = folder_target(tmp_path)
        record = await manager.start(target, "local")
        session = manager.get(record["id"])
        folder.rmdir()
        await manager.end(record["id"])
        assert session.status == "exited" and session.folder_missing is True
        folder.mkdir()
        assert manager.attach(record["id"]).initial[0]["folder_missing"] is False
        folder.rmdir()
        assert manager.attach(record["id"]).initial[0]["folder_missing"] is True

    asyncio.run(scenario())


def test_the_exit_marks_tasks_unfinished_and_flags_a_folder_removed_before_it(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        target, folder = folder_target(tmp_path)
        record = await manager.start(target, "local")
        factory.clients[0].feed(task_started_message("t1", CLAUDE_ID))
        await settle()
        folder.rmdir()
        await manager.end(record["id"])
        session = manager.get(record["id"])
        assert session.folder_missing is True
        assert [t["unfinished"] for t in session.task_book.snapshot()[0]] == [True]

    asyncio.run(scenario())


def test_input_right_after_the_folder_is_removed_is_refused_without_a_tick(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        target, folder = folder_target(tmp_path)
        record = await manager.start(target, "local")
        session = manager.get(record["id"])
        viewer = manager.attach(record["id"])
        drain(viewer)
        folder.rmdir()  # no check_folder call: the input itself must notice

        with pytest.raises(FolderMissingError):
            await session.send("hello", "m1")

        assert session.folder_missing is True and factory.clients[0].queries == []
        assert "status" in frame_types(drain(viewer))

    asyncio.run(scenario())


def test_a_retry_of_an_already_delivered_id_is_acked_after_the_folder_is_removed(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        target, folder = folder_target(tmp_path)
        record = await manager.start(target, "local")
        session = manager.get(record["id"])
        await session.send("hello", "m1")
        folder.rmdir()

        await session.send("hello", "m1")  # acked, not refused
        with pytest.raises(FolderMissingError):
            await session.send("again", "m2")

        assert factory.clients[0].queries == ["hello"]

    asyncio.run(scenario())


def test_input_is_refused_with_the_folder_name_while_the_folder_is_gone(factory, tmp_path):
    async def scenario():
        manager = make_manager(factory, tmp_path)
        target, folder = folder_target(tmp_path)
        record = await manager.start(target, "local")
        session = manager.get(record["id"])
        factory.clients[0].feed(task_started_message("t1", CLAUDE_ID))
        await settle()
        folder.rmdir()
        session.check_folder()
        client = factory.clients[0]

        with pytest.raises(FolderMissingError) as sent:
            await session.send("hello", "m1")
        assert str(sent.value) == "jdoe-wt"
        with pytest.raises(FolderMissingError):
            await session.set_mode("plan")
        with pytest.raises(FolderMissingError):
            await session.end_task("t1")

        assert client.queries == [] and client.modes == [] and client.stopped_tasks == []

    asyncio.run(scenario())
