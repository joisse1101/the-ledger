"""The host's WebSocket server (real, on loopback, with a fake SDK client) and the backend's host client.

No real `claude` starts: the host runs on `FakeSdkFactory`, and the client's process spawner is a fake
that copies a running in-process host's file into the client's ledger folder.
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
from pathlib import Path

import pytest
from claude_agent_sdk import CLIConnectionError, ProcessError
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, InvalidStatus

from app.core import log_context, log_setup
from app.core.terminal_host import HOST_FILE_NAME, HOST_PROTOCOL, SECRET_HEADER
from app.infra.terminal_host_client import (
    TerminalHostClient,
    TerminalHostError,
    TerminalHostOutdatedError,
    TerminalSessionLimitError,
    TerminalSessionNotFoundError,
    TerminalSpawnFailedError,
    default_backend_url,
    pid_is_alive,
)
from app.terminal_host.server import HostServer
from app.terminal_host.sessions import SessionManager
from terminal_host_fakes import (
    FakeClock,
    FakeKiller,
    FakeSdkFactory,
    init_message,
    pid_of,
    reset_message,
    result_message,
    task_notification_message,
    task_progress_message,
    task_started_message,
    task_updated_message,
    text_message,
    tool_use_message,
)
from log_events import events

TARGET = {"target_id": "t1", "path": "C:\\repo", "guard_root": "C:\\repo", "label": "repo"}
RESUME_ID = "0f6c1c2e-1d3b-4a8e-9c55-2b7f4e5a9d10"


@pytest.fixture(autouse=True)
def existing_folder(tmp_path_factory, monkeypatch):
    """The host checks a session's folder, so the shared target points at a folder that exists."""
    folder = str(tmp_path_factory.mktemp("jdoe_repo"))
    monkeypatch.setitem(TARGET, "path", folder)
    monkeypatch.setitem(TARGET, "guard_root", folder)


class HostFixture:
    def __init__(self, ledger: Path, factory: FakeSdkFactory, server: HostServer, clock: FakeClock) -> None:
        self.ledger, self.factory, self.server, self.clock = ledger, factory, server, clock

    @property
    def info(self) -> dict:
        return json.loads((self.ledger / HOST_FILE_NAME).read_text(encoding="utf-8"))

    def url(self, path: str) -> str:
        return f"ws://127.0.0.1:{self.info['port']}{path}"

    def headers(self) -> dict:
        return {SECRET_HEADER: self.info["secret"]}


async def with_host(tmp_path: Path, body, server_kwargs=None, **manager_kwargs) -> None:
    ledger = tmp_path / "host-ledger"
    factory, clock = FakeSdkFactory(), FakeClock()
    manager = SessionManager(
        FakeKiller(),
        ledger,
        client_factory=factory,
        clock=clock,
        pid_of=pid_of,
        **{"exit_grace": 0.05, **manager_kwargs},
    )
    server = HostServer(manager, ledger, tick_seconds=0.02, **(server_kwargs or {}))
    await server.start()
    try:
        await body(HostFixture(ledger, factory, server, clock))
    finally:
        factory.finish_all()
        await server.stop()


def client_for(ledger: Path, **kwargs) -> TerminalHostClient:
    return TerminalHostClient(ledger, start_timeout=2.0, poll_seconds=0.02, **kwargs)


async def control(host: HostFixture, request: dict) -> dict:
    async with connect(host.url("/control"), additional_headers=host.headers()) as ws:
        await ws.send(json.dumps(request))
        return json.loads(await ws.recv())


def start_request() -> dict:
    return {"op": "start", "target": TARGET, "started_by": "local"}


async def recv_json(ws, timeout: float = 2) -> dict:
    return json.loads(await asyncio.wait_for(ws.recv(), timeout))


async def started_session(host: HostFixture) -> str:
    return (await control(host, start_request()))["session"]["id"]


def attach_url(host: HostFixture, session_id: str) -> str:
    return host.url(f"/sessions/{session_id}/attach")


def test_host_file_holds_port_secret_pid_and_protocol_and_goes_on_clean_exit(tmp_path):
    async def body(host):
        assert set(host.info) == {"port", "secret", "pid", "protocol"}
        assert host.info["protocol"] == HOST_PROTOCOL and host.info["pid"] == os.getpid()

    asyncio.run(with_host(tmp_path, body))
    assert not (tmp_path / "host-ledger" / HOST_FILE_NAME).exists()


def test_connection_without_the_secret_is_refused(tmp_path):
    async def body(host):
        for headers in ({}, {SECRET_HEADER: "wrong"}):
            with pytest.raises(InvalidStatus) as err:
                async with connect(host.url("/control"), additional_headers=headers):
                    pass
            assert err.value.response.status_code == 403

    asyncio.run(with_host(tmp_path, body))


def test_server_binds_loopback_only(tmp_path):
    async def body(host):
        bound = host.server._server.sockets[0].getsockname()[0]
        assert bound == "127.0.0.1"

    asyncio.run(with_host(tmp_path, body))


def test_control_start_list_end_and_errors(tmp_path):
    async def body(host):
        started = await control(host, start_request())
        assert started["ok"] and started["session"]["status"] == "running"

        listed = await control(host, {"op": "list"})
        assert [s["id"] for s in listed["sessions"]] == [started["session"]["id"]]

        ended = await control(host, {"op": "end", "id": started["session"]["id"]})
        assert ended["session"]["status"] == "exited"

        missing = await control(host, {"op": "end", "id": "nope"})
        assert (missing["ok"], missing["error"]) == (False, "not_found")
        bad = await control(host, {"op": "start", "target": {"path": "x"}, "started_by": "local"})
        assert (bad["ok"], bad["error"]) == (False, "bad_request")

    asyncio.run(with_host(tmp_path, body))


def test_start_over_the_wire_obeys_the_max_running_of_the_request(tmp_path):
    async def body(host):
        assert (await control(host, {**start_request(), "max_running": 2}))["ok"]
        assert (await control(host, {**start_request(), "max_running": 2}))["ok"]
        refused = await control(host, {**start_request(), "max_running": 2})
        assert (refused["ok"], refused["error"]) == (False, "limit")
        for bad in (0, 11, "3", True):
            reply = await control(host, {**start_request(), "max_running": bad})
            assert (reply["ok"], reply["error"]) == (False, "bad_request")
        assert len(host.factory.clients) == 2

    asyncio.run(with_host(tmp_path, body))


def test_without_max_running_the_default_of_four_applies(tmp_path):
    async def body(host):
        for _ in range(4):
            assert (await control(host, start_request()))["ok"]
        refused = await control(host, start_request())
        assert (refused["ok"], refused["error"]) == (False, "limit")

    asyncio.run(with_host(tmp_path, body))


def test_attach_sends_status_then_the_current_turn_then_live_events_to_every_viewer(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        client = host.factory.clients[0]
        client.feed(init_message("cid-1", commands=("compact", "review")))
        client.feed(text_message("turn one", "cid-1"))
        client.feed(result_message("cid-1"))
        client.feed(text_message("replayed", "cid-1"))
        await asyncio.sleep(0.1)

        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as first:
            async with connect(attach_url(host, session_id), additional_headers=host.headers()) as second:
                for ws in (first, second):
                    status = await recv_json(ws)
                    assert status == {
                        "type": "status", "state": "idle", "claude_session_id": "cid-1",
                        "permission_mode": "default", "model": "m", "worktree": None,
                        "slash_commands": ["compact", "review"], "ended_by": None, "crash_tool": None, "folder_missing": False,
                    }
                    assert await recv_json(ws) == {"type": "tasks", "tasks": [], "omitted": 0}
                    replay = await recv_json(ws)
                    assert replay["type"] == "event" and replay["message"]["content"][0]["text"] == "replayed"
                    assert replay["message"]["kind"] == "AssistantMessage"
                client.feed(text_message("live", "cid-1"))
                for ws in (first, second):
                    live = await recv_json(ws)
                    assert live["seq"] == replay["seq"] + 1 and live["message"]["content"][0]["text"] == "live"
                assert (await control(host, {"op": "list"}))["sessions"][0]["viewers"] == 2
        await asyncio.sleep(0.1)
        assert (await control(host, {"op": "list"}))["sessions"][0]["viewers"] == 0

    asyncio.run(with_host(tmp_path, body))


def test_a_viewer_gets_the_task_list_right_after_the_status(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        client = host.factory.clients[0]
        client.feed(init_message("cid-1"))
        client.feed(task_started_message("t1", "cid-1", description="Watch the build"))
        await asyncio.sleep(0.1)

        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            assert (await recv_json(ws))["type"] == "status"
            frame = await recv_json(ws)
            assert frame["type"] == "tasks" and frame["omitted"] == 0
            assert [(t["id"], t["state"]) for t in frame["tasks"]] == [("t1", "running")]
            assert [(await recv_json(ws))["type"] for _ in range(2)] == ["event", "event"]  # the replayed init and start
            client.feed(task_notification_message("t1", "cid-1"))
            assert (await recv_json(ws))["type"] == "event"
            changed = await recv_json(ws)
            assert changed["type"] == "tasks" and changed["tasks"][0]["state"] == "done"

    asyncio.run(with_host(tmp_path, body))


def test_a_worktree_in_the_start_target_reaches_the_record_and_a_late_viewers_first_status_frame(tmp_path):
    async def body(host):
        request = {**start_request(), "target": {**TARGET, "worktree": "feature-x"}}
        started = (await control(host, request))["session"]
        assert started["worktree"] == "feature-x" and started["model"] is None
        host.factory.clients[0].feed(init_message("cid-1", model="claude-opus-4-5"))
        await asyncio.sleep(0.1)

        async with connect(attach_url(host, started["id"]), additional_headers=host.headers()) as ws:
            status = await recv_json(ws)
        assert status["model"] == "claude-opus-4-5" and status["worktree"] == "feature-x"
        listed = (await control(host, {"op": "list"}))["sessions"][0]
        assert listed["model"] == "claude-opus-4-5" and listed["worktree"] == "feature-x"

    asyncio.run(with_host(tmp_path, body))


def test_a_start_target_without_worktree_from_an_older_backend_still_parses(tmp_path):
    async def body(host):
        started = (await control(host, start_request()))["session"]
        assert started["worktree"] is None
        bad = await control(host, {**start_request(), "target": {**TARGET, "worktree": 5}})
        assert (bad["ok"], bad["error"]) == (False, "bad_request")

    asyncio.run(with_host(tmp_path, body))


def test_inbound_send_and_set_mode_reach_the_client(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        client = host.factory.clients[0]
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            await recv_json(ws)  # the status
            await recv_json(ws)  # the tasks list
            await ws.send(json.dumps({"type": "send", "text": "héllo"}))
            await ws.send(json.dumps({"type": "set_mode", "mode": "plan"}))
            await ws.send(json.dumps({"type": "set_mode", "mode": "bypassPermissions"}))
            await asyncio.sleep(0.1)

            assert client.queries == ["héllo"] and client.interrupts == 0
            assert client.modes == ["plan", "bypassPermissions"]
            states = [await recv_json(ws) for _ in range(2)]  # busy after the send, then the new mode
            assert [f["state"] for f in states] == ["busy", "busy"]
            assert states[-1]["permission_mode"] == "plan"

    asyncio.run(with_host(tmp_path, body))


def test_an_oversized_message_gets_an_error_event_and_the_connection_stays(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        client = host.factory.clients[0]
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            await recv_json(ws)
            await recv_json(ws)  # the tasks list
            await ws.send(json.dumps({"type": "send", "text": "x" * (100 * 1024 + 1)}))
            error = await recv_json(ws)
            assert error["type"] == "error" and "100 KB" in error["message"]
            assert client.queries == []

            await ws.send(json.dumps({"type": "send", "text": "é" * (50 * 1024 + 1)}))  # 2 bytes each
            assert (await recv_json(ws))["type"] == "error"

            await ws.send(json.dumps({"type": "send", "text": "x" * (100 * 1024)}))  # exactly the cap
            await asyncio.sleep(0.1)
            assert len(client.queries[0]) == 100 * 1024

    asyncio.run(with_host(tmp_path, body))


@pytest.mark.parametrize(
    "frame",
    [
        "not json",
        "[1, 2]",
        '"send"',
        json.dumps({"type": "resize", "cols": 1, "rows": 1}),
        json.dumps({"type": "input", "data": "ls"}),
        json.dumps({"text": "no type"}),
        json.dumps({"type": "interrupt"}),
        json.dumps({"type": "send"}),
        json.dumps({"type": "send", "text": 5}),
        json.dumps({"type": "send", "text": ""}),
        json.dumps({"type": "set_mode", "mode": "yolo"}),
        json.dumps({"type": "set_mode", "mode": "dontAsk"}),
        json.dumps({"type": "set_mode", "mode": "auto"}),
        json.dumps({"type": "set_mode"}),
        b"\x00binary",
    ],
)
def test_an_unknown_or_malformed_frame_gets_an_error_event_and_is_dropped(tmp_path, frame):
    async def body(host):
        session_id = await started_session(host)
        client = host.factory.clients[0]
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            await recv_json(ws)
            await recv_json(ws)  # the tasks list
            await ws.send(frame)
            error = await recv_json(ws)
            assert error["type"] == "error" and error["message"]

            await ws.send(json.dumps({"type": "send", "text": "still here"}))  # the connection still works
            await asyncio.sleep(0.1)
            assert client.interrupts == 0 and client.queries == ["still here"] and client.modes == []

    asyncio.run(with_host(tmp_path, body))


def test_the_interrupt_frame_gets_the_unknown_frame_error_and_never_reaches_the_client(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        client = host.factory.clients[0]
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            await recv_json(ws)
            await recv_json(ws)  # the tasks list
            await ws.send(json.dumps({"type": "interrupt"}))
            assert await recv_json(ws) == {"type": "error", "message": "unknown frame type"}
            assert client.interrupts == 0

    asyncio.run(with_host(tmp_path, body))


def test_a_late_viewer_gets_how_it_ended_in_the_status_frame_and_the_exit_frame(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        client = host.factory.clients[0]
        client.feed(tool_use_message("tu-1", "Bash", {"command": "make all"}, "cid-1"))
        client.crash(ProcessError("died", exit_code=2))
        await asyncio.sleep(0.1)
        wanted = {"tool_use_id": "tu-1", "name": "Bash", "summary": "make all"}

        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            status = await recv_json(ws)
            assert status["ended_by"] == "crash" and status["crash_tool"] == wanted
            assert (await recv_json(ws))["type"] == "tasks"
            frames = [await recv_json(ws) for _ in range(2)]  # the replayed tool call, then the exit
            assert frames[-1] == {
                "type": "exit", "code": 2, "ended_at": frames[-1]["ended_at"], "ended_by": "crash", "crash_tool": wanted,
            }
        listed = (await control(host, {"op": "list"}))["sessions"][0]
        assert listed["ended_by"] == "crash" and listed["crash_tool"] == wanted

    asyncio.run(with_host(tmp_path, body))


def test_a_crash_names_the_main_conversations_running_tool_not_a_subagents(tmp_path):
    async def body(host):
        await started_session(host)
        client = host.factory.clients[0]
        client.feed(tool_use_message("tu-main", "Bash", {"command": "make all"}, "cid-1"))
        client.feed(tool_use_message("tu-sub", "Grep", {"pattern": "x"}, "cid-1", parent_tool_use_id="tu-agent"))
        client.crash(ProcessError("died", exit_code=2))
        await asyncio.sleep(0.1)

        listed = (await control(host, {"op": "list"}))["sessions"][0]
        assert listed["crash_tool"] == {"tool_use_id": "tu-main", "name": "Bash", "summary": "make all"}

    asyncio.run(with_host(tmp_path, body))


def test_the_exit_frame_of_an_ended_session_says_user_and_has_no_tool(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            await recv_json(ws)
            await recv_json(ws)  # the tasks list
            await control(host, {"op": "end", "id": session_id})
            status = await recv_json(ws)  # the status frame sent as the session exits
            exit_frame = await recv_json(ws)
            assert status["type"] == "status" and status["ended_by"] == "user"
            assert exit_frame["type"] == "exit" and exit_frame["ended_by"] == "user"
            assert exit_frame["crash_tool"] is None

    asyncio.run(with_host(tmp_path, body))


def test_input_the_client_refuses_gets_an_error_event_without_the_sdk_text(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        host.factory.clients[0].refuse_input = CLIConnectionError("secret detail")
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            await recv_json(ws)
            await recv_json(ws)  # the tasks list
            await ws.send(json.dumps({"type": "send", "text": "hi"}))
            error = await recv_json(ws)
            assert error["type"] == "error" and "secret" not in error["message"]

    asyncio.run(with_host(tmp_path, body))


def test_clear_sends_a_cleared_event_to_an_attached_viewer(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        client = host.factory.clients[0]
        client.feed(init_message("cid-1"))
        await asyncio.sleep(0.05)
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            await recv_json(ws)  # the status
            await recv_json(ws)  # the tasks list
            await recv_json(ws)  # the replayed init
            client.feed(reset_message("cid-1"))
            client.feed(init_message("cid-2"))
            seen = [await recv_json(ws) for _ in range(4)]
            assert {"type": "cleared", "claude_session_id": "cid-2"} in seen
            assert seen[0]["message"]["kind"] == "ConversationResetMessage"

    asyncio.run(with_host(tmp_path, body))


def test_shutdown_replies_then_stops_the_host(tmp_path):
    async def body(host):
        assert (await control(host, {"op": "shutdown"}))["ok"] is True
        await asyncio.wait_for(host.server.wait_stopped(), 2)

    asyncio.run(with_host(tmp_path, body))


def test_attach_to_an_exited_session_gets_status_then_exit_and_input_gets_an_error(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        await control(host, {"op": "end", "id": session_id})

        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            assert (await recv_json(ws))["state"] == "exited"
            assert (await recv_json(ws))["type"] == "tasks"
            frame = await recv_json(ws)
            assert frame["type"] == "exit" and frame["code"] == 0 and frame["ended_at"]
            await ws.send(json.dumps({"type": "send", "text": "x"}))
            error = await recv_json(ws)
            assert error["type"] == "error" and "ended" in error["message"]
        assert host.factory.clients[0].queries == []

    asyncio.run(with_host(tmp_path, body))


def test_attach_to_an_unknown_session_is_a_404(tmp_path):
    async def body(host):
        with pytest.raises(InvalidStatus) as err:
            async with connect(host.url("/sessions/nope/attach"), additional_headers=host.headers()):
                pass
        assert err.value.response.status_code == 404

    asyncio.run(with_host(tmp_path, body))


def test_host_stops_itself_when_idle(tmp_path):
    async def body(host):
        host.clock.advance(minutes=11)
        await asyncio.wait_for(host.server.wait_stopped(), 2)

    asyncio.run(with_host(tmp_path, body))


# ------------------------------------------------------------------ the backend client


def spawner_copying(host: HostFixture, dest_ledger: Path, calls: list):
    """A fake process start: records the call and publishes the running host's file, as a new host would."""

    def spawn(argv, **kwargs):
        calls.append((argv, kwargs))
        dest_ledger.mkdir(parents=True, exist_ok=True)
        shutil.copy(host.ledger / HOST_FILE_NAME, dest_ledger / HOST_FILE_NAME)

    return spawn


def test_client_finds_the_running_host_from_the_file_without_starting_one(tmp_path):
    async def body(host):
        calls: list = []
        client = client_for(host.ledger, spawn=spawner_copying(host, host.ledger, calls))
        first = await client.ensure_host()
        second = await client_for(host.ledger, spawn=spawner_copying(host, host.ledger, calls)).ensure_host()
        assert first == second and first.port == host.info["port"]
        assert calls == []

    asyncio.run(with_host(tmp_path, body))


def test_client_replaces_a_stale_file_with_a_fresh_start(tmp_path):
    async def body(host):
        client_ledger = tmp_path / "client-ledger"
        client_ledger.mkdir()
        (client_ledger / HOST_FILE_NAME).write_text(
            json.dumps({"port": 1, "secret": "old", "pid": 2_000_000_000}), encoding="utf-8"
        )
        calls: list = []
        client = client_for(client_ledger, spawn=spawner_copying(host, client_ledger, calls))

        info = await client.ensure_host()

        assert len(calls) == 1
        argv, kwargs = calls[0]
        assert argv[1:] == ["-m", "app.terminal_host"]
        assert kwargs["cwd"].endswith("api")
        assert kwargs["creationflags"] & 0x08000000  # CREATE_NO_WINDOW
        assert kwargs["creationflags"] & 0x00000008  # DETACHED_PROCESS
        assert info.port == host.info["port"] and info.secret == host.info["secret"]

    asyncio.run(with_host(tmp_path, body))


def test_client_starts_a_host_when_there_is_no_file(tmp_path):
    async def body(host):
        client_ledger = tmp_path / "client-ledger"
        calls: list = []
        client = client_for(client_ledger, spawn=spawner_copying(host, client_ledger, calls))
        assert (await client.ensure_host()).pid == os.getpid()
        assert len(calls) == 1

    asyncio.run(with_host(tmp_path, body))


def test_client_start_list_end_and_attach_through_the_host(tmp_path):
    async def body(host):
        client = client_for(host.ledger, spawn=spawner_copying(host, host.ledger, []))
        session = await client.start(TARGET, "local", 100, 30, max_running=3)
        assert [s["id"] for s in await client.list_sessions()] == [session["id"]]

        host.factory.clients[0].feed(text_message("hi", "cid-1"))
        await asyncio.sleep(0.1)
        ws = await client.attach(session["id"])
        assert (await recv_json(ws))["type"] == "status"
        assert (await recv_json(ws))["type"] == "tasks"
        assert (await recv_json(ws))["message"]["content"][0]["text"] == "hi"
        await ws.close()

        assert (await client.end(session["id"]))["status"] == "exited"
        with pytest.raises(TerminalSessionNotFoundError):
            await client.end("nope")
        with pytest.raises(TerminalSessionNotFoundError):
            await client.attach("nope")

    asyncio.run(with_host(tmp_path, body))


def test_client_maps_limit_and_spawn_failures(tmp_path):
    async def body(host):
        client = client_for(host.ledger, spawn=spawner_copying(host, host.ledger, []))
        await client.start(TARGET, "local", max_running=1)
        with pytest.raises(TerminalSessionLimitError):
            await client.start(TARGET, "local", max_running=1)

    asyncio.run(with_host(tmp_path, body))

    async def failing(host):
        host.factory.connect_error = CLIConnectionError("no claude")
        client = client_for(host.ledger, spawn=spawner_copying(host, host.ledger, []))
        with pytest.raises(TerminalSpawnFailedError):
            await client.start(TARGET, "local")

    asyncio.run(with_host(tmp_path / "second", failing))


def test_pid_is_alive_tells_this_process_from_a_dead_one():
    assert pid_is_alive(os.getpid())
    assert not pid_is_alive(2_000_000_000)


def test_client_sends_the_resume_id_to_a_current_host(tmp_path):
    async def body(host):
        client = client_for(host.ledger, spawn=spawner_copying(host, host.ledger, []))

        record = await client.start(TARGET, "local", mode="resume", resume_id=RESUME_ID)

        assert host.factory.clients[0].options.resume == RESUME_ID
        assert record["claude_session_id"] == RESUME_ID

    asyncio.run(with_host(tmp_path, body))


def test_client_sends_the_base_commit_to_a_current_host(tmp_path):
    async def body(host):
        client = client_for(host.ledger, spawn=spawner_copying(host, host.ledger, []))

        record = await client.start(TARGET, "local", base_commit="e" * 40)

        assert record["base_commit"] == "e" * 40

    asyncio.run(with_host(tmp_path, body))


def test_the_host_refuses_an_unknown_mode_and_continue_over_the_wire(tmp_path):
    async def body(host):
        for mode in ("fork", "continue"):
            reply = await control(host, {**start_request(), "mode": mode})
            assert reply["ok"] is False and reply["error"] == "bad_request"
        assert host.factory.clients == []

    asyncio.run(with_host(tmp_path, body))


def test_permission_mode_over_the_wire_reaches_the_sdk_options_and_the_record(tmp_path):
    async def body(host):
        reply = await control(host, {**start_request(), "permission_mode": "plan"})
        assert reply["ok"] and reply["session"]["permission_mode"] == "plan"
        assert host.factory.clients[0].options.permission_mode == "plan"

        omitted = await control(host, start_request())
        assert omitted["session"]["permission_mode"] == "default"
        assert host.factory.clients[1].options.permission_mode == "default"

    asyncio.run(with_host(tmp_path, body))


def test_base_commit_over_the_wire_reaches_the_record_and_a_bad_one_is_ignored(tmp_path):
    good = "b" * 40
    async def body(host):
        reply = await control(host, {**start_request(), "max_running": 10, "base_commit": good})
        assert reply["ok"] and reply["session"]["base_commit"] == good

        omitted = await control(host, {**start_request(), "max_running": 10})
        assert omitted["session"]["base_commit"] is None

        for value in ("--output=x", "B" * 40, "a" * 39, 7, ""):
            reply = await control(host, {**start_request(), "max_running": 10, "base_commit": value})
            assert reply["ok"] and reply["session"]["base_commit"] is None

    asyncio.run(with_host(tmp_path, body))


def test_the_host_refuses_an_unknown_permission_mode_and_starts_nothing(tmp_path):
    async def body(host):
        for value in ("everything", 3, ""):
            reply = await control(host, {**start_request(), "permission_mode": value})
            assert reply["ok"] is False and reply["error"] == "bad_request"
        assert host.factory.clients == []

    asyncio.run(with_host(tmp_path, body))


def old_host_file(host: HostFixture, client_ledger: Path, **changes) -> None:
    """A host file as a pre-SDK host wrote it: the running test host's port and secret, but no protocol number."""
    published = {k: v for k, v in host.info.items() if k != "protocol"}
    client_ledger.mkdir(parents=True, exist_ok=True)
    (client_ledger / HOST_FILE_NAME).write_text(json.dumps({**published, **changes}), encoding="utf-8")


def alive_until_stopped(host: HostFixture, spawned: list):
    """A liveness check for the test host: alive until it was asked to shut down, and alive again once a
    replacement was 'started' (the same in-process host stands in for it)."""
    return lambda pid: bool(spawned) or not host.server._stopped.is_set()


def test_client_stops_and_replaces_an_older_host_that_runs_no_session(tmp_path):
    async def body(host):
        client_ledger = tmp_path / "client-ledger"
        old_host_file(host, client_ledger)
        spawned: list = []
        client = client_for(
            client_ledger, spawn=spawner_copying(host, client_ledger, spawned), pid_alive=alive_until_stopped(host, spawned)
        )

        info = await client.ensure_host()

        assert host.server._stopped.is_set()  # it was asked to shut down, as Stop-Ledger asks
        assert len(spawned) == 1 and info.protocol == HOST_PROTOCOL

    asyncio.run(with_host(tmp_path, body))


def test_client_replaces_an_older_host_when_its_only_sessions_have_exited(tmp_path):
    async def body(host):
        await started_session(host)
        host.factory.finish_all()
        await asyncio.sleep(0.1)
        client_ledger = tmp_path / "client-ledger"
        old_host_file(host, client_ledger, protocol=1)
        spawned: list = []
        client = client_for(
            client_ledger, spawn=spawner_copying(host, client_ledger, spawned), pid_alive=alive_until_stopped(host, spawned)
        )

        assert (await client.ensure_host()).protocol == HOST_PROTOCOL
        assert len(spawned) == 1

    asyncio.run(with_host(tmp_path, body))


def test_client_refuses_a_start_beside_an_older_host_that_runs_sessions(tmp_path):
    async def body(host):
        await started_session(host)  # the "older" host runs a session
        client_ledger = tmp_path / "client-ledger"
        old_host_file(host, client_ledger)
        spawned: list = []
        client = client_for(client_ledger, spawn=spawner_copying(host, client_ledger, spawned))

        with pytest.raises(TerminalHostOutdatedError) as err:
            await client.start(TARGET, "local")

        assert "end" in str(err.value) and "Stop-Ledger.ps1" in str(err.value) and "Start-Ledger.ps1" in str(err.value)
        assert not host.server._stopped.is_set() and spawned == []
        assert len(host.factory.clients) == 1  # nothing was started beside it
        assert (await client.ensure_host()).protocol == 0  # reads (list, attach) still reach it

    asyncio.run(with_host(tmp_path, body))


def test_an_older_host_that_will_not_stop_is_an_error_not_a_hang(tmp_path):
    async def body(host):
        client_ledger = tmp_path / "client-ledger"
        old_host_file(host, client_ledger)
        spawned: list = []
        client = client_for(
            client_ledger, spawn=spawner_copying(host, client_ledger, spawned), pid_alive=lambda pid: True, stop_timeout=0.2
        )

        with pytest.raises(TerminalHostError, match="Stop-Ledger.ps1"):
            await client.ensure_host()
        assert spawned == []

    asyncio.run(with_host(tmp_path, body))


def test_list_answer_reports_the_protocol(tmp_path):
    async def body(host):
        assert (await control(host, {"op": "list"}))["protocol"] == HOST_PROTOCOL == 2

    asyncio.run(with_host(tmp_path, body))


def test_control_requests_carry_the_backend_url_and_the_host_keeps_the_latest(tmp_path):
    async def body(host):
        urls = host.seen_urls
        client = client_for(host.ledger, spawn=spawner_copying(host, host.ledger, []), backend_url=lambda: "http://127.0.0.1:8123")
        session = await client.start(TARGET, "local")
        await client.list_sessions()
        await client.end(session["id"])
        assert urls == ["http://127.0.0.1:8123"] * 3

        moved = client_for(host.ledger, backend_url=lambda: "http://127.0.0.1:8456")
        await moved.list_sessions()  # the backend restarted on another port
        assert urls[-1] == "http://127.0.0.1:8456"

    seen: list = []

    async def wrapped(host):
        host.seen_urls = seen
        await body(host)

    asyncio.run(with_host(tmp_path, wrapped, server_kwargs={"on_backend_url": seen.append}))


def test_a_backend_url_that_is_not_loopback_is_refused_by_the_host(tmp_path):
    async def body(host):
        reply = await control(host, {"op": "list", "backend_url": "http://example.com:8501"})
        assert reply["ok"] is False and reply["error"] == "bad_request"
        assert seen == []

        assert (await control(host, {"op": "list"}))["ok"]  # no URL is fine: the last one stays

    seen: list = []
    asyncio.run(with_host(tmp_path, body, server_kwargs={"on_backend_url": seen.append}))


def test_the_default_backend_url_follows_the_port_the_server_runs_on(monkeypatch):
    monkeypatch.setenv("LEDGER_PORT", "8533")
    assert default_backend_url() == "http://127.0.0.1:8533"
    monkeypatch.setenv("LEDGER_PORT", "junk")
    assert default_backend_url() == "http://127.0.0.1:8501"
    monkeypatch.delenv("LEDGER_PORT")
    assert default_backend_url() == "http://127.0.0.1:8501"


# ------------------------------------------------------------------ the request ID in the control message


REQUEST_ID = "0123456789abcdef0123456789abcdef"


def host_control_lines() -> list[dict]:
    """The `terminal_host.control` records written to terminal-host.jsonl so far (the log folder is a temp one)."""
    path = Path(os.environ["LEDGER_LOG_DIR"]) / "terminal-host.jsonl"
    if not path.exists():
        return []
    records = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
    return [r for r in records if r["attributes"].get("event") == "terminal_host.control"]


def host_log_lines(event: str) -> list[dict]:
    """The records of `event` in terminal-host.jsonl so far."""
    path = Path(os.environ["LEDGER_LOG_DIR"]) / "terminal-host.jsonl"
    if not path.exists():
        return []
    records = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
    return [r for r in records if r["attributes"].get("event") == event]


def test_an_idle_host_logs_idle_exit_in_its_own_log_file(tmp_path, logged):
    log_setup.configure("terminal-host")

    async def body(host):
        host.clock.advance(minutes=11)
        await asyncio.wait_for(host.server.wait_stopped(), 2)

    asyncio.run(with_host(tmp_path, body))

    assert [e for e in events(logged) if e[0] == "terminal_host.idle_exit"] == [("terminal_host.idle_exit", "INFO", {})]
    lines = host_log_lines("terminal_host.idle_exit")
    assert len(lines) == 1 and lines[0]["severity_text"] == "INFO"


def test_a_shutdown_request_logs_shutdown_requested_in_the_host_log_file(tmp_path, logged):
    log_setup.configure("terminal-host")

    async def body(host):
        assert (await control(host, {"op": "shutdown"}))["ok"] is True
        await asyncio.wait_for(host.server.wait_stopped(), 2)

    asyncio.run(with_host(tmp_path, body))

    assert [e for e in events(logged) if e[0] == "terminal_host.shutdown_requested"] == [
        ("terminal_host.shutdown_requested", "INFO", {})
    ]
    assert len(host_log_lines("terminal_host.shutdown_requested")) == 1


def test_a_session_that_ignores_the_exit_request_logs_exit_timeout_with_its_id_in_the_host_log_file(tmp_path):
    log_setup.configure("terminal-host")
    ended = []

    async def body(host):
        session_id = (await control(host, start_request()))["session"]["id"]
        ended.append(session_id)
        host.factory.clients[0].stuck = True  # it does not let go, so the host stops its process tree
        await control(host, {"op": "end", "id": session_id})

    asyncio.run(with_host(tmp_path, body))

    (line,) = host_log_lines("terminal.exit_timeout")
    assert line["severity_text"] == "WARNING"
    assert line["attributes"] == {"event": "terminal.exit_timeout", "session": ended[0], "action": "kill_tree"}


def test_a_start_sent_inside_a_request_id_gives_a_host_line_with_that_trace_id(tmp_path):
    log_setup.configure("terminal-host")

    async def body(host):
        client = client_for(host.ledger, spawn=spawner_copying(host, host.ledger, []))
        token = log_context.set_request_id(REQUEST_ID)
        try:
            session = await client.start(TARGET, "local")
        finally:
            log_context.reset_request_id(token)
        await client.end(session["id"])  # no request ID now

    asyncio.run(with_host(tmp_path, body))

    start_line, end_line = host_control_lines()
    assert start_line["attributes"] == {"event": "terminal_host.control", "op": "start"}
    assert start_line["trace_id"] == REQUEST_ID
    assert "trace_id" not in end_line


def test_a_request_sent_with_no_request_id_gives_host_lines_without_one(tmp_path):
    log_setup.configure("terminal-host")

    async def body(host):
        client = client_for(host.ledger, spawn=spawner_copying(host, host.ledger, []))
        await client.start(TARGET, "local")

    asyncio.run(with_host(tmp_path, body))

    lines = host_control_lines()
    assert [line["attributes"]["op"] for line in lines] == ["start"]
    assert "trace_id" not in lines[0]


def test_an_old_style_request_without_a_trace_id_key_still_works(tmp_path):
    log_setup.configure("terminal-host")

    async def body(host):
        started = await control(host, start_request())
        assert started["ok"] and started["session"]["status"] == "running"
        assert (await control(host, {"op": "list"}))["ok"]
        assert (await control(host, {"op": "end", "id": started["session"]["id"]}))["ok"]

    asyncio.run(with_host(tmp_path, body))

    lines = host_control_lines()
    assert [line["attributes"]["op"] for line in lines] == ["start", "end"]
    assert all("trace_id" not in line for line in lines)


def test_a_malformed_trace_id_is_ignored_and_the_request_still_works(tmp_path):
    log_setup.configure("terminal-host")

    async def body(host):
        for bad in ("not-a-trace-id", REQUEST_ID.upper(), REQUEST_ID + "0", 12345, None):
            assert (await control(host, {"op": "list", "trace_id": bad}))["ok"]
            started = await control(host, {**start_request(), "trace_id": bad})
            assert started["ok"]
            # Ending each session keeps the run under the four-session limit.
            assert (await control(host, {"op": "end", "id": started["session"]["id"], "trace_id": bad}))["ok"]

    asyncio.run(with_host(tmp_path, body))

    lines = host_control_lines()
    assert len(lines) == 10
    assert all("trace_id" not in line for line in lines)


def test_a_trace_id_does_not_stay_bound_after_its_operation(tmp_path):
    log_setup.configure("terminal-host")

    async def body(host):
        async with connect(host.url("/control"), additional_headers=host.headers()) as ws:
            await ws.send(json.dumps({**start_request(), "trace_id": REQUEST_ID}))
            await ws.recv()
            await ws.send(json.dumps(start_request()))  # same connection, no trace_id
            await ws.recv()

    asyncio.run(with_host(tmp_path, body))

    with_id, without_id = host_control_lines()
    assert with_id["trace_id"] == REQUEST_ID
    assert "trace_id" not in without_id


# ------------------------------------------------------------------ end_task and task_output


async def running_task(host, task_id: str = "t1", **notification) -> str:
    """Start a session whose task `task_id` runs, or has ended when `notification` is given; returns its id."""
    session_id = await started_session(host)
    client = host.factory.clients[0]
    client.feed(task_started_message(task_id, "cid-1"))
    if notification:
        client.feed(task_notification_message(task_id, "cid-1", **notification))
    await asyncio.sleep(0.1)
    return session_id


@pytest.mark.parametrize(
    "frame",
    [
        {"type": "end_task"},
        {"type": "end_task", "task_id": ""},
        {"type": "end_task", "task_id": 5},
    ],
)
def test_an_end_task_frame_without_a_task_id_gets_an_error_and_reaches_nobody(tmp_path, frame):
    async def body(host):
        session_id = await started_session(host)
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            await recv_json(ws)
            await recv_json(ws)  # the tasks list
            await ws.send(json.dumps(frame))
            error = await recv_json(ws)
            assert error["type"] == "error" and "task_id" in error["message"]
            assert host.factory.clients[0].stopped_tasks == []

    asyncio.run(with_host(tmp_path, body))



def test_end_task_over_the_wire_stops_the_task_and_the_list_changes_only_on_the_killed_message(tmp_path):
    async def body(host):
        session_id = await running_task(host)
        client = host.factory.clients[0]
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            assert [(await recv_json(ws))["type"] for _ in range(3)] == ["status", "tasks", "event"]
            await ws.send(json.dumps({"type": "end_task", "task_id": "t1"}))
            await asyncio.sleep(0.1)
            assert client.stopped_tasks == ["t1"]
            with pytest.raises(asyncio.TimeoutError):  # no frame: the task is still listed as running
                await recv_json(ws, timeout=0.1)

            client.feed(task_updated_message("t1", "cid-1", status="killed"))
            assert (await recv_json(ws))["type"] == "event"
            changed = await recv_json(ws)
            assert changed["type"] == "tasks"
            assert [(t["state"], t["end_status"]) for t in changed["tasks"]] == [("done", "killed")]

    asyncio.run(with_host(tmp_path, body))


@pytest.mark.parametrize(
    ("task_id", "ended", "message"),
    [("nope", False, "no such task"), ("t1", True, "the task is not running")],
)
def test_end_task_for_an_unknown_or_ended_task_gets_an_error_and_never_reaches_the_client(
    tmp_path, task_id, ended, message
):
    async def body(host):
        session_id = await running_task(host, **({"status": "completed"} if ended else {}))
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            await recv_json(ws)
            await recv_json(ws)  # the tasks list
            await ws.send(json.dumps({"type": "end_task", "task_id": task_id}))
            while (frame := await recv_json(ws))["type"] != "error":
                pass
            assert frame["message"] == message
            assert host.factory.clients[0].stopped_tasks == []

    asyncio.run(with_host(tmp_path, body))


def test_end_task_the_sdk_refuses_gets_an_error_without_the_sdk_text(tmp_path):
    async def body(host):
        session_id = await running_task(host)
        host.factory.clients[0].refuse_input = CLIConnectionError("pipe closed, distinctive-sdk-text")
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            await recv_json(ws)
            await recv_json(ws)  # the tasks list
            await ws.send(json.dumps({"type": "end_task", "task_id": "t1"}))
            while (frame := await recv_json(ws))["type"] != "error":
                pass
            assert frame["message"] == "claude did not accept the end_task"

    asyncio.run(with_host(tmp_path, body))


def test_the_task_output_op_reads_the_listed_tasks_file(tmp_path):
    output = tmp_path / "t1.log"
    output.write_text("hello from the task", encoding="utf-8")

    async def body(host):
        session_id = await running_task(host, status="completed", output_file=str(output))

        answer = await control(host, {"op": "task_output", "id": session_id, "task_id": "t1"})

        assert answer == {"ok": True, "text": "hello from the task", "truncated": False, "source": "file"}

    asyncio.run(with_host(tmp_path, body))


def test_the_task_output_op_answers_from_progress_lines_for_a_running_task(tmp_path):
    async def body(host):
        session_id = await running_task(host)
        host.factory.clients[0].feed(task_progress_message("t1", "cid-1", description="Compiling"))
        await asyncio.sleep(0.1)

        answer = await control(host, {"op": "task_output", "id": session_id, "task_id": "t1"})

        assert answer == {"ok": True, "text": "Compiling", "truncated": False, "source": "progress"}

    asyncio.run(with_host(tmp_path, body))


def test_the_task_output_op_refuses_an_unknown_task_session_or_missing_field(tmp_path):
    async def body(host):
        session_id = await running_task(host)

        unknown_task = await control(host, {"op": "task_output", "id": session_id, "task_id": "nope"})
        unknown_session = await control(host, {"op": "task_output", "id": "nope", "task_id": "t1"})
        no_task = await control(host, {"op": "task_output", "id": session_id})

        assert (unknown_task["ok"], unknown_task["error"]) == (False, "not_found")
        assert (unknown_session["ok"], unknown_session["error"]) == (False, "not_found")
        assert (no_task["ok"], no_task["error"]) == (False, "bad_request")

    asyncio.run(with_host(tmp_path, body))


def test_an_idle_viewer_gets_a_heartbeat_frame_every_interval(tmp_path, monkeypatch):
    monkeypatch.setattr("app.terminal_host.server.HEARTBEAT_INTERVAL_S", 0.1)

    async def body(host):
        session_id = await started_session(host)
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            await recv_json(ws)  # status
            await recv_json(ws)  # the tasks list

            first = await recv_json(ws)
            second = await recv_json(ws)

            assert first == {"type": "heartbeat"}
            assert second == {"type": "heartbeat"}

    asyncio.run(with_host(tmp_path, body))


def test_a_viewer_that_keeps_receiving_events_gets_no_heartbeat(tmp_path, monkeypatch):
    monkeypatch.setattr("app.terminal_host.server.HEARTBEAT_INTERVAL_S", 0.3)

    async def body(host):
        session_id = await started_session(host)
        client = host.factory.clients[0]
        client.feed(init_message("cid-1"))
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            await recv_json(ws)  # status
            await recv_json(ws)  # the tasks list
            received = []

            for number in range(5):
                client.feed(text_message(f"live {number}", "cid-1"))
                received.append(await recv_json(ws))
                await asyncio.sleep(0.1)

            assert "heartbeat" not in [frame["type"] for frame in received]

    asyncio.run(with_host(tmp_path, body))


def test_an_exit_event_still_ends_the_output_pump_so_no_heartbeat_follows(tmp_path, monkeypatch):
    monkeypatch.setattr("app.terminal_host.server.HEARTBEAT_INTERVAL_S", 0.1)

    async def body(host):
        session_id = await started_session(host)
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            await recv_json(ws)  # status
            await recv_json(ws)  # the tasks list
            await control(host, {"op": "end", "id": session_id})
            frames = []
            while not frames or frames[-1]["type"] != "exit":
                frames.append(await recv_json(ws))

            with pytest.raises(asyncio.TimeoutError):
                await recv_json(ws, timeout=0.5)

    asyncio.run(with_host(tmp_path, body))


async def recv_until(ws, frame_type: str) -> dict:
    """The next frame of this type; state and other frames that arrive first are skipped."""
    while True:
        frame = await recv_json(ws)
        if frame["type"] == frame_type:
            return frame


async def attached(host: HostFixture, session_id: str):
    ws = await connect(attach_url(host, session_id), additional_headers=host.headers())
    await recv_json(ws)  # the status
    await recv_json(ws)  # the tasks list
    return ws


def test_a_send_with_an_id_is_acknowledged_to_that_viewer_only_after_the_client_took_it(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        client = host.factory.clients[0]
        sender, other = await attached(host, session_id), await attached(host, session_id)
        async with sender, other:
            await sender.send(json.dumps({"type": "send", "id": "m1", "text": "hi"}))
            assert await recv_until(sender, "sent") == {"type": "sent", "id": "m1"}
            assert client.queries == ["hi"]
            await asyncio.sleep(0.1)
            seen = []
            while True:
                try:
                    seen.append(await recv_json(other, 0.1))
                except asyncio.TimeoutError:
                    break
            assert all(frame["type"] != "sent" for frame in seen)

    asyncio.run(with_host(tmp_path, body))


def test_a_send_without_an_id_is_delivered_and_not_acknowledged(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        client = host.factory.clients[0]
        async with await attached(host, session_id) as ws:
            await ws.send(json.dumps({"type": "send", "text": "hi"}))
            assert (await recv_json(ws))["type"] == "status"  # busy after the send, then nothing more
            with pytest.raises(asyncio.TimeoutError):
                await recv_json(ws, 0.3)
            assert client.queries == ["hi"]

    asyncio.run(with_host(tmp_path, body))


def test_a_send_the_client_refuses_gets_an_error_naming_its_id_and_no_ack(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        host.factory.clients[0].refuse_input = CLIConnectionError("secret detail")
        async with await attached(host, session_id) as ws:
            await ws.send(json.dumps({"type": "send", "id": "m2", "text": "hi"}))
            error = await recv_until(ws, "error")
            assert error["id"] == "m2" and "secret" not in error["message"]

    asyncio.run(with_host(tmp_path, body))


def test_an_error_without_a_message_id_carries_no_id_field(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        host.factory.clients[0].refuse_input = CLIConnectionError("x")
        async with await attached(host, session_id) as ws:
            await ws.send(json.dumps({"type": "send", "text": "hi"}))
            assert "id" not in await recv_until(ws, "error")

    asyncio.run(with_host(tmp_path, body))


def test_a_send_with_an_id_after_the_session_ended_gets_an_error_naming_its_id(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        await control(host, {"op": "end", "id": session_id})
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            await ws.send(json.dumps({"type": "send", "id": "m3", "text": "x"}))
            error = await recv_until(ws, "error")
            assert error["id"] == "m3" and "ended" in error["message"]

    asyncio.run(with_host(tmp_path, body))


def test_a_repeated_message_id_is_acknowledged_again_and_delivered_once(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        client = host.factory.clients[0]
        async with await attached(host, session_id) as ws:
            for _ in range(2):
                await ws.send(json.dumps({"type": "send", "id": "m1", "text": "hi"}))
                assert (await recv_until(ws, "sent"))["id"] == "m1"
            assert client.queries == ["hi"]

    asyncio.run(with_host(tmp_path, body))


def test_a_message_id_the_client_refused_is_not_remembered_so_a_retry_is_delivered(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        client = host.factory.clients[0]
        client.refuse_input = CLIConnectionError("x")
        async with await attached(host, session_id) as ws:
            await ws.send(json.dumps({"type": "send", "id": "m1", "text": "hi"}))
            await recv_until(ws, "error")
            client.refuse_input = None
            await ws.send(json.dumps({"type": "send", "id": "m1", "text": "hi"}))
            await recv_until(ws, "sent")
            assert client.queries == ["hi"]

    asyncio.run(with_host(tmp_path, body))


def test_a_viewer_that_left_before_the_ack_ends_the_input_loop_without_a_delivery_error():
    delivered, sent_frames = [], []

    class Session:
        async def send(self, text, message_id=None):
            delivered.append((text, message_id))

    class ClosedAfterTakingIt:
        def __aiter__(self):
            return self._frames()

        async def _frames(self):
            yield json.dumps({"type": "send", "id": "m1", "text": "hi"})
            yield json.dumps({"type": "send", "id": "m2", "text": "again"})

        async def send(self, frame):
            sent_frames.append(json.loads(frame))
            raise ConnectionClosed(None, None)

    viewer = type("Viewer", (), {"session": Session()})()
    server = object.__new__(HostServer)

    asyncio.run(server._pump_input(ClosedAfterTakingIt(), viewer))

    assert delivered == [("hi", "m1")]  # the loop ended at the closed socket
    assert sent_frames == [{"type": "sent", "id": "m1"}]  # no error frame was tried for it


def test_message_ids_are_remembered_per_session(tmp_path):
    async def body(host):
        first, second = await started_session(host), await started_session(host)
        for session_id, client in zip((first, second), host.factory.clients):
            async with await attached(host, session_id) as ws:
                await ws.send(json.dumps({"type": "send", "id": "m1", "text": "hi"}))
                await recv_until(ws, "sent")
                assert client.queries == ["hi"]

    asyncio.run(with_host(tmp_path, body))


def test_only_the_last_fifty_message_ids_are_remembered(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        client = host.factory.clients[0]
        async with await attached(host, session_id) as ws:
            for number in range(51):
                await ws.send(json.dumps({"type": "send", "id": f"m{number}", "text": f"t{number}"}))
                await recv_until(ws, "sent")
            await ws.send(json.dumps({"type": "send", "id": "m0", "text": "again"}))  # forgotten: delivered
            await recv_until(ws, "sent")
            assert client.queries[-1] == "again" and len(client.queries) == 52

    asyncio.run(with_host(tmp_path, body))


@pytest.mark.parametrize(
    "bad_id", ["", "a b", "a/b", "é", "x" * 65, 5, True, ["m1"]],
)
def test_a_bad_message_id_is_refused_and_nothing_is_delivered(tmp_path, bad_id):
    async def body(host):
        session_id = await started_session(host)
        client = host.factory.clients[0]
        async with await attached(host, session_id) as ws:
            await ws.send(json.dumps({"type": "send", "id": bad_id, "text": "hi"}))
            error = await recv_until(ws, "error")
            assert "`id`" in error["message"] and "id" not in error
            assert client.queries == []

    asyncio.run(with_host(tmp_path, body))


def test_a_message_id_of_exactly_sixty_four_allowed_characters_is_accepted(tmp_path):
    async def body(host):
        session_id = await started_session(host)
        async with await attached(host, session_id) as ws:
            good = "aZ09-_" * 10 + "abcd"
            await ws.send(json.dumps({"type": "send", "id": good, "text": "hi"}))
            assert (await recv_until(ws, "sent"))["id"] == good

    asyncio.run(with_host(tmp_path, body))


def test_a_removed_folder_is_noticed_by_a_viewer_whose_session_never_goes_idle(tmp_path, monkeypatch):
    monkeypatch.setattr("app.terminal_host.server.HEARTBEAT_INTERVAL_S", 0.2)
    folder = tmp_path / "jdoe-wt"
    folder.mkdir()

    async def body(host):
        request = {**start_request(), "target": {**TARGET, "path": str(folder)}}
        session_id = (await control(host, request))["session"]["id"]
        client = host.factory.clients[0]
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            await recv_json(ws)
            await recv_json(ws)
            folder.rmdir()
            status = None
            for _ in range(200):  # a frame every 50 ms: the idle timeout never fires
                client.feed(text_message("busy", "cid-1"))
                await asyncio.sleep(0.05)
                while status is None:  # read everything that is waiting
                    try:
                        frame = await asyncio.wait_for(recv_json(ws), 0.01)
                    except asyncio.TimeoutError:
                        break
                    if frame["type"] == "status" and frame["folder_missing"]:
                        status = frame
                if status is not None:
                    break
            assert status is not None and status["folder_missing"] is True

    asyncio.run(with_host(tmp_path, body))


def test_a_removed_folder_reaches_a_viewer_on_the_idle_tick_and_input_gets_an_error_naming_it(tmp_path, monkeypatch):
    monkeypatch.setattr("app.terminal_host.server.HEARTBEAT_INTERVAL_S", 0.1)
    folder = tmp_path / "jdoe-wt"
    folder.mkdir()

    async def body(host):
        request = {**start_request(), "target": {**TARGET, "path": str(folder)}}
        session_id = (await control(host, request))["session"]["id"]
        client = host.factory.clients[0]
        async with connect(attach_url(host, session_id), additional_headers=host.headers()) as ws:
            assert (await recv_json(ws))["folder_missing"] is False
            await recv_json(ws)  # the tasks list
            folder.rmdir()
            frames = []
            while not any(f["type"] == "status" for f in frames):
                frames.append(await recv_json(ws))
            status = next(f for f in frames if f["type"] == "status")
            assert status["folder_missing"] is True

            await ws.send(json.dumps({"type": "send", "text": "hi", "id": "m1"}))
            await ws.send(json.dumps({"type": "set_mode", "mode": "plan"}))
            await ws.send(json.dumps({"type": "end_task", "task_id": "t1"}))
            errors = []
            while len(errors) < 3:
                frame = await recv_json(ws)
                if frame["type"] == "error":
                    errors.append(frame)
            assert errors[0] == {"type": "error", "message": "The folder jdoe-wt was removed.", "id": "m1"}
            assert errors[1] == {"type": "error", "message": "The folder jdoe-wt was removed."}
            assert errors[2] == {"type": "error", "message": "The folder jdoe-wt was removed."}
        assert client.queries == [] and client.modes == [] and client.stopped_tasks == []

    asyncio.run(with_host(tmp_path, body))
