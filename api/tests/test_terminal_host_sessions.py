"""The session manager on a fake pseudo-terminal: start, replay, fan-out, limits, end, purge."""

from __future__ import annotations

import asyncio
import json
from datetime import timedelta

import pytest

from app.terminal_host.sessions import (
    EXIT_KEYS,
    GUARD_ROOT_ENV,
    BadStartError,
    ExitEvent,
    SessionLimitError,
    SessionManager,
    SessionNotFoundError,
    SessionTarget,
    SpawnFailedError,
)
from terminal_host_fakes import FakeBackend, FakeClock, FakeKiller

TARGET = SessionTarget(target_id="t1", path="C:\\repo\\wt", guard_root="C:\\repo", label="repo wt")


@pytest.fixture
def backend():
    fake = FakeBackend()
    yield fake
    fake.finish_all()


def make_manager(backend, tmp_path, clock=None, environ=None, **kwargs):
    return SessionManager(
        backend,
        FakeKiller(backend),
        tmp_path,
        clock=clock or FakeClock(),
        find_claude=lambda: "C:\\bin\\claude.exe",
        environ=environ or {"PATH": "x"},
        python="C:\\venv\\python.exe",
        **{"exit_grace": 0.05, "exit_key_pause": 0, **kwargs},
    )


async def settle():
    for _ in range(5):
        await asyncio.sleep(0.02)


def test_start_runs_claude_with_session_id_settings_and_guard_root(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path)
        record = manager.start(TARGET, "local", 100, 30)

        pty = backend.spawned[0]
        settings = tmp_path / "terminals" / f"{record['id']}.settings.json"
        assert pty.argv == ["C:\\bin\\claude.exe", "--session-id", record["id"], "--settings", str(settings)]
        assert pty.cwd == TARGET.path
        assert pty.env["LEDGER_TERMINAL_ROOT"] == TARGET.guard_root
        assert pty.env["PATH"] == "x"
        assert pty.size == (100, 30)
        assert record["status"] == "running" and record["started_by"] == "local"
        assert record["cwd"] == TARGET.path and record["guard_root"] == TARGET.guard_root

        hook = json.loads(settings.read_text(encoding="utf-8"))["hooks"]["PreToolUse"][0]
        assert hook["matcher"] == "Read|Edit|Write|MultiEdit|NotebookEdit|Glob|Grep|Bash|PowerShell"
        command = hook["hooks"][0]["command"]
        assert command.startswith('"C:\\venv\\python.exe" -I "') and command.endswith('terminal_guard.py"')

    asyncio.run(scenario())


def settings_path(tmp_path, record):
    return str(tmp_path / "terminals" / f"{record['id']}.settings.json")


CLAUDE = "C:\\bin\\claude.exe"  # what make_manager's find_claude returns
RESUME_ID = "0f6c1c2e-1d3b-4a8e-9c55-2b7f4e5a9d10"


def test_continue_mode_runs_claude_continue_with_the_guard_and_no_session_id(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path)
        record = manager.start(TARGET, "local", mode="continue")

        assert backend.spawned[0].argv == [
            CLAUDE, "--continue","--settings", settings_path(tmp_path, record)
        ]
        assert backend.spawned[0].env["LEDGER_TERMINAL_ROOT"] == TARGET.guard_root

    asyncio.run(scenario())


def test_resume_mode_without_an_id_opens_claudes_picker(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path)
        record = manager.start(TARGET, "local", mode="resume")

        assert backend.spawned[0].argv == [
            CLAUDE, "--resume", "--settings", settings_path(tmp_path, record)
        ]

    asyncio.run(scenario())


def test_resume_mode_with_an_id_resumes_that_session(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path)
        record = manager.start(TARGET, "local", mode="resume", resume_id=RESUME_ID)

        assert backend.spawned[0].argv == [
            CLAUDE, "--resume", RESUME_ID, "--settings", settings_path(tmp_path, record)
        ]

    asyncio.run(scenario())


def test_continue_and_resume_starts_carry_the_guard_settings_and_root(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path)
        for kwargs in ({"mode": "continue"}, {"mode": "resume", "resume_id": RESUME_ID}):
            record = manager.start(TARGET, "local", **kwargs)
            pty = backend.spawned[-1]
            settings = tmp_path / "terminals" / f"{record['id']}.settings.json"

            assert pty.argv[pty.argv.index("--settings") + 1] == str(settings)
            assert pty.env[GUARD_ROOT_ENV] == TARGET.guard_root
            hook = json.loads(settings.read_text(encoding="utf-8"))["hooks"]["PreToolUse"][0]
            assert hook["hooks"][0]["command"].endswith('terminal_guard.py"')

    asyncio.run(scenario())


def test_an_unknown_mode_or_a_bad_resume_id_starts_nothing(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path)
        for kwargs in (
            {"mode": "fork"},
            {"mode": "resume", "resume_id": "x & calc"},
            {"mode": "continue", "resume_id": RESUME_ID},
            {"mode": "new", "resume_id": RESUME_ID},
        ):
            with pytest.raises(BadStartError):
                manager.start(TARGET, "local", **kwargs)
        assert backend.spawned == []

    asyncio.run(scenario())


def test_the_limit_counts_continue_and_resume_starts(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path)
        for mode in ("new", "continue", "resume", "new"):
            manager.start(TARGET, "local", mode=mode)
        with pytest.raises(SessionLimitError):
            manager.start(TARGET, "local", mode="resume")

    asyncio.run(scenario())


def test_a_session_record_names_the_child_pid(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path)
        assert manager.start(TARGET, "local", mode="continue")["pid"] == backend.spawned[0].pid

    asyncio.run(scenario())


def test_start_drops_the_markers_of_a_parent_claude_session_but_keeps_user_settings(backend, tmp_path):
    async def scenario():
        environ = {
            "PATH": "x",
            "CLAUDECODE": "1",
            "CLAUDE_CODE_CHILD_SESSION": "1",
            "CLAUDE_CODE_SESSION_ID": "parent",
            "CLAUDE_CODE_SUBAGENT_MODEL": "sonnet",
        }
        manager = make_manager(backend, tmp_path, environ=environ)
        manager.start(TARGET, "local")

        env = backend.spawned[0].env
        assert "CLAUDECODE" not in env
        assert "CLAUDE_CODE_CHILD_SESSION" not in env
        assert "CLAUDE_CODE_SESSION_ID" not in env
        assert env["CLAUDE_CODE_SUBAGENT_MODEL"] == "sonnet"
        assert env["PATH"] == "x"

    asyncio.run(scenario())


def test_start_runs_a_cmd_shim_through_cmd_exe(backend, tmp_path):
    async def scenario():
        manager = SessionManager(
            backend, FakeKiller(backend), tmp_path, find_claude=lambda: "C:\\npm\\claude.cmd", environ={}
        )
        manager.start(TARGET, "local")
        assert backend.spawned[0].argv[:3] == ["cmd.exe", "/c", "C:\\npm\\claude.cmd"]

    asyncio.run(scenario())


def test_start_fails_clearly_when_claude_is_missing(backend, tmp_path):
    async def scenario():
        manager = SessionManager(backend, FakeKiller(backend), tmp_path, find_claude=lambda: None, environ={})
        with pytest.raises(SpawnFailedError, match="not found"):
            manager.start(TARGET, "local")
        assert backend.spawned == []

    asyncio.run(scenario())


def test_failed_spawn_leaves_no_settings_file(backend, tmp_path):
    async def scenario():
        backend.fail_with = OSError("no conpty")
        manager = make_manager(backend, tmp_path)
        with pytest.raises(SpawnFailedError):
            manager.start(TARGET, "local")
        assert list((tmp_path / "terminals").glob("*.json")) == []

    asyncio.run(scenario())


def test_new_viewer_gets_replay_then_live_output_in_order(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path)
        session_id = manager.start(TARGET, "local")["id"]
        pty = backend.spawned[0]
        pty.feed("one ")
        pty.feed("two ")
        await settle()

        viewer = manager.attach(session_id)
        pty.feed("three")
        chunk = await asyncio.wait_for(viewer.queue.get(), 2)

        assert viewer.replay == b"one two "
        assert chunk == b"three"

    asyncio.run(scenario())


def test_two_viewers_both_see_output_and_are_counted(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path)
        session_id = manager.start(TARGET, "local")["id"]
        first, second = manager.attach(session_id), manager.attach(session_id)
        backend.spawned[0].feed("hello")

        assert await asyncio.wait_for(first.queue.get(), 2) == b"hello"
        assert await asyncio.wait_for(second.queue.get(), 2) == b"hello"
        assert manager.list_sessions()[0]["viewers"] == 2
        first.close()
        assert manager.list_sessions()[0]["viewers"] == 1

    asyncio.run(scenario())


def test_resize_to_the_current_size_does_not_touch_the_pty(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path)
        session = manager.get(manager.start(TARGET, "local", 100, 30)["id"])
        pty = backend.spawned[0]
        resized = []
        pty.resize = lambda cols, rows: resized.append((cols, rows))

        session.resize(100, 30)
        session.resize(60, 20)
        session.resize(60, 20)
        session.resize(100, 30)

        assert resized == [(60, 20), (100, 30)]

    asyncio.run(scenario())


def test_replay_buffer_keeps_only_the_last_bytes(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path, replay_limit=8)
        session_id = manager.start(TARGET, "local")["id"]
        backend.spawned[0].feed("0123456789ABCDEF")
        await settle()
        assert manager.attach(session_id).replay == b"89ABCDEF"

    asyncio.run(scenario())


def test_fifth_start_is_refused_but_an_exited_session_frees_a_slot(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path)
        ids = [manager.start(TARGET, "local")["id"] for _ in range(4)]
        with pytest.raises(SessionLimitError):
            manager.start(TARGET, "local")

        await manager.end(ids[0])
        manager.start(TARGET, "local")
        assert len(backend.spawned) == 5

    asyncio.run(scenario())


def test_end_asks_claude_to_exit_and_does_not_kill_when_it_does(backend, tmp_path):
    async def scenario():
        backend.obeys_exit = True
        manager = make_manager(backend, tmp_path, exit_grace=2)
        session_id = manager.start(TARGET, "local")["id"]

        record = await manager.end(session_id)

        assert backend.spawned[0].written == list(EXIT_KEYS)
        assert (record["status"], record["exit_code"]) == ("exited", 0)
        assert manager._killer.killed == []

    asyncio.run(scenario())


def test_end_kills_the_process_tree_when_claude_does_not_exit_in_time(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path)
        session_id = manager.start(TARGET, "local")["id"]
        viewer = manager.attach(session_id)

        record = await manager.end(session_id)

        assert backend.spawned[0].written == list(EXIT_KEYS)
        assert record["status"] == "exited" and record["ended_at"] is not None
        assert manager._killer.killed == [backend.spawned[0].pid]
        assert await asyncio.wait_for(viewer.queue.get(), 2) == ExitEvent(1, record["ended_at"])
        assert manager.list_sessions()[0]["status"] == "exited"

    asyncio.run(scenario())


def test_a_process_that_exits_on_its_own_is_marked_exited_with_its_code(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path)
        manager.start(TARGET, "local")
        backend.spawned[0].finish(3)
        await settle()
        listed = manager.list_sessions()[0]
        assert (listed["status"], listed["exit_code"]) == ("exited", 3)

    asyncio.run(scenario())


def test_attaching_to_an_exited_session_gives_the_replay_and_the_exit(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path)
        session_id = manager.start(TARGET, "local")["id"]
        backend.spawned[0].feed("bye")
        await settle()
        await manager.end(session_id)

        viewer = manager.attach(session_id)
        assert viewer.replay == b"bye"
        assert isinstance(await asyncio.wait_for(viewer.queue.get(), 2), ExitEvent)
        manager.get(session_id).write("ignored")
        assert backend.spawned[0].written == list(EXIT_KEYS)  # only the ask to exit, not "ignored"

    asyncio.run(scenario())


def test_exited_sessions_and_their_settings_are_purged_after_ten_minutes(backend, tmp_path):
    async def scenario():
        clock = FakeClock()
        manager = make_manager(backend, tmp_path, clock=clock)
        session_id = manager.start(TARGET, "local")["id"]
        await manager.end(session_id)
        settings = tmp_path / "terminals" / f"{session_id}.settings.json"

        clock.advance(minutes=9, seconds=59)
        assert len(manager.list_sessions()) == 1 and settings.exists()
        clock.advance(seconds=2)
        assert manager.list_sessions() == [] and not settings.exists()
        with pytest.raises(SessionNotFoundError):
            manager.attach(session_id)

    asyncio.run(scenario())


def test_host_is_idle_ten_minutes_after_its_last_session_is_gone(backend, tmp_path):
    async def scenario():
        clock = FakeClock()
        manager = make_manager(backend, tmp_path, clock=clock)
        session_id = manager.start(TARGET, "local")["id"]
        clock.advance(minutes=30)
        assert not manager.idle_expired()  # a running session keeps the host alive

        await manager.end(session_id)
        clock.advance(minutes=10, seconds=1)  # purged now
        assert not manager.idle_expired()  # the idle period starts at the purge
        clock.advance(minutes=10)
        assert manager.idle_expired()

    asyncio.run(scenario())


def test_a_host_that_never_had_a_session_goes_idle_too(backend, tmp_path):
    async def scenario():
        clock = FakeClock()
        manager = make_manager(backend, tmp_path, clock=clock)
        clock.advance(minutes=9)
        assert not manager.idle_expired()
        clock.advance(minutes=2)
        assert manager.idle_expired()

    asyncio.run(scenario())


def test_session_ids_are_fresh_uuids(backend, tmp_path):
    async def scenario():
        manager = make_manager(backend, tmp_path)
        first, second = manager.start(TARGET, "local")["id"], manager.start(TARGET, "dev-1")["id"]
        assert first != second and len(first) == 36
        assert manager.list_sessions()[1]["started_by"] == "dev-1"

    asyncio.run(scenario())


def test_default_timings_are_ten_minutes_and_four_sessions():
    from app.core import terminal_host as consts

    assert consts.MAX_RUNNING_SESSIONS == 4
    assert timedelta(seconds=consts.EXITED_RETENTION_SECONDS) == timedelta(minutes=10)
    assert timedelta(seconds=consts.IDLE_EXIT_SECONDS) == timedelta(minutes=10)
    assert consts.REPLAY_BUFFER_BYTES == 256 * 1024
