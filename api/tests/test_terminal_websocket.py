"""The terminal WebSocket: tickets, origin check, the relay, and closing connections on Remote off or revoke."""

import asyncio
import json

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect, WebSocketState

from app import deps
from app import main as app_main
from app.domain.device_pairing import Challenges, DeviceCredentials, PairRequests
from app.domain.pending_decisions import PendingDecisions
from app.domain.terminal_connections import ConnectionRegistry
from app.domain.terminal_tickets import TerminalTickets
from app.repositories.device_store import Device
from app.routers.terminal_relay import Viewer
from app.services import device_service, terminal_service
from log_events import events
from tests.fake_terminal_host_client import FakeConnection
from tests.test_device_pairing import Clock

TOKEN = "s3cret-token-value_0123456789"
LOCAL_ORIGIN = "http://localhost"
PHONE_HOST = "192.168.1.20:8501"
PHONE_ORIGIN = f"http://{PHONE_HOST}"
# TestClient addresses every WebSocket as ws://testserver, so the Host header is set by hand.
LOCAL_HEADERS = {"origin": LOCAL_ORIGIN, "host": "localhost"}
PHONE_HEADERS = {"origin": PHONE_ORIGIN, "host": PHONE_HOST}
POLICY_VIOLATION = 1008
NORMAL_CLOSE = 1000


def local(headers=None):
    return TestClient(
        app_main.app, base_url="http://localhost", client=("127.0.0.1", 50000),
        headers={"X-Requested-With": "ledger", **(headers or {})},
    )


def phone(credential=None):
    headers = {"X-Requested-With": "ledger", "Authorization": f"Bearer {TOKEN}"}
    if credential:
        headers["X-Ledger-Device"] = credential
    return TestClient(
        app_main.app, base_url=f"http://{PHONE_HOST}", client=("192.168.1.50", 5000), headers=headers
    )


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture(autouse=True)
def state(monkeypatch, tmp_path, clock):
    monkeypatch.setattr(deps, "decisions", PendingDecisions())
    monkeypatch.setattr(deps, "access_token", None)
    monkeypatch.setattr(deps, "pair_requests", PairRequests(clock=clock))
    monkeypatch.setattr(deps, "challenges", Challenges(clock=clock))
    monkeypatch.setattr(deps, "device_credentials", DeviceCredentials(clock=clock))
    monkeypatch.setattr(deps, "terminal_tickets", TerminalTickets(clock=clock))
    monkeypatch.setattr(deps, "terminal_connections", ConnectionRegistry())
    monkeypatch.setattr(device_service, "clock", clock)
    monkeypatch.setattr(device_service, "_stores", {})
    monkeypatch.setenv("LEDGER_DEVICES_PATH", str(tmp_path / "devices.json"))
    terminal_service.connect_device_events()


@pytest.fixture
def host():
    deps.terminal_host.add_session("s1")
    return deps.terminal_host


@pytest.fixture
def remote_ready(monkeypatch):
    monkeypatch.setattr(deps, "access_token", TOKEN)
    deps.decisions.set_remote_mode(True, 8 * 3600)


def pair(device_id, clock):
    """Pair a device and give it a live credential."""
    device_service._store().save(Device(device_id, device_id, {}, clock(), clock()))
    return deps.device_credentials.issue(device_id)[0]


def local_ticket(session_id="s1"):
    return local().post(f"/api/terminals/{session_id}/ticket").json()["ticket"]


def phone_ticket(credential, session_id="s1"):
    return phone(credential).post(f"/api/terminals/{session_id}/ticket").json()["ticket"]


def assert_refused(client, url, origin=LOCAL_ORIGIN):
    headers = {"origin": origin, "host": client.base_url.netloc.decode()}
    with pytest.raises(WebSocketDisconnect) as refused:
        with client.websocket_connect(url, headers=headers):
            pass
    assert refused.value.code == POLICY_VIOLATION


@pytest.mark.parametrize("path", ["/ws", "/api/ws", "/api/terminals/s1", "/api/terminals/s1/ws/extra", "/api/terminals//ws"])
def test_other_websocket_paths_still_close_with_1008(remote_ready, path):
    assert_refused(phone(), path, PHONE_ORIGIN)
    assert_refused(local(), path)


def test_a_remote_websocket_is_refused_while_remote_mode_is_off(host, monkeypatch):
    monkeypatch.setattr(deps, "access_token", None)

    assert_refused(phone(), "/api/terminals/s1/ws?ticket=whatever", PHONE_ORIGIN)


def test_a_local_websocket_needs_a_loopback_host(host):
    url = "/api/terminals/s1/ws?ticket=" + local_ticket()
    client = TestClient(app_main.app, base_url="http://evil.example", client=("127.0.0.1", 50000))

    assert_refused(client, url, "http://evil.example")


def test_a_local_viewer_gets_the_output_and_its_keystrokes_reach_the_session(host):
    host.frames = [b"\x1b[2Jhello", json.dumps({"type": "exit", "code": 0, "ended_at": "t"})]
    url = f"/api/terminals/s1/ws?ticket={local_ticket()}"

    with local().websocket_connect(url, headers=LOCAL_HEADERS) as socket:
        assert socket.receive_bytes() == b"\x1b[2Jhello"
        assert json.loads(socket.receive_text())["type"] == "exit"
        keys = json.dumps({"type": "input", "data": "/"})
        resize = json.dumps({"type": "resize", "cols": 120, "rows": 40})
        socket.send_text(keys)
        socket.send_text(resize)

    assert host.connections[0].sent == [keys, resize]
    assert host.connections[0].closed


def test_the_relay_passes_a_tasks_frame_from_the_host_unchanged(host):
    tasks_frame = json.dumps({
        "type": "tasks", "omitted": 0,
        "tasks": [{"id": "t1", "name": "mock-agent", "description": "Mock task", "state": "running", "unfinished": False}],
    })
    host.frames = [tasks_frame]
    url = f"/api/terminals/s1/ws?ticket={local_ticket()}"

    with local().websocket_connect(url, headers=LOCAL_HEADERS) as socket:
        assert socket.receive_text() == tasks_frame


def test_the_relay_passes_an_end_task_frame_to_the_host_untouched(host):
    end_task = json.dumps({"type": "end_task", "task_id": "t1"})
    url = f"/api/terminals/s1/ws?ticket={local_ticket()}"

    with local().websocket_connect(url, headers=LOCAL_HEADERS) as socket:
        socket.send_text(end_task)

    assert host.connections[0].sent == [end_task]


def test_the_relay_passes_the_exit_frame_with_how_it_ended_and_the_host_error_for_an_interrupt_frame(host):
    exit_frame = json.dumps({
        "type": "exit", "code": 2, "ended_at": "t", "ended_by": "crash",
        "crash_tool": {"tool_use_id": "tu-1", "name": "Bash", "summary": "make"},
    })
    host_error = json.dumps({"type": "error", "message": "unknown frame type"})
    host.frames = [host_error, exit_frame]
    url = f"/api/terminals/s1/ws?ticket={local_ticket()}"
    interrupt = json.dumps({"type": "interrupt"})

    with local().websocket_connect(url, headers=LOCAL_HEADERS) as socket:
        socket.send_text(interrupt)
        assert socket.receive_text() == host_error
        assert socket.receive_text() == exit_frame

    assert host.connections[0].sent == [interrupt]  # the relay does not know the frame: the host refuses it


def test_no_log_record_holds_terminal_output_or_typed_input(host, logged):
    output = b"distinctive-screen-text"
    host.frames = [output, json.dumps({"type": "exit", "code": 0, "ended_at": "t"})]
    url = f"/api/terminals/s1/ws?ticket={local_ticket()}"

    with local().websocket_connect(url, headers=LOCAL_HEADERS) as socket:
        socket.receive_bytes()
        socket.receive_text()
        socket.send_text(json.dumps({"type": "input", "data": "distinctive-typed-secret"}))

    assert logged != []
    assert "distinctive-screen-text" not in json.dumps(logged)
    assert "distinctive-typed-secret" not in json.dumps(logged)


class _ClosedBrowser:
    """A browser connection that has already gone: every send and close raises, as Starlette does."""

    application_state = WebSocketState.CONNECTED

    async def send_text(self, text):
        raise RuntimeError("Cannot call send once a close message has been sent. C:\\Users\\mock\\secret")

    async def close(self, code):
        raise WebSocketDisconnect(code)


def test_a_browser_that_closed_first_logs_relay_closed_at_info_with_the_error_type_only(logged):
    viewer = Viewer(_ClosedBrowser(), FakeConnection([]), True)

    asyncio.run(viewer.close_with_reason("Remote mode turned off"))

    assert [e for e in events(logged) if e[0] == "terminal.relay_closed"] == [
        ("terminal.relay_closed", "INFO", {"result": "already_closed", "error_type": "RuntimeError"}),
        ("terminal.relay_closed", "INFO", {"result": "already_closed", "error_type": "WebSocketDisconnect"}),
        ("terminal.relay_closed", "INFO", {"result": "already_closed", "error_type": "WebSocketDisconnect"}),
    ]
    assert "secret" not in json.dumps(logged)


def test_a_paired_device_connects_while_remote_mode_is_ready(host, remote_ready, clock):
    host.frames = [b"screen"]
    url = f"/api/terminals/s1/ws?ticket={phone_ticket(pair('dev-1', clock))}"

    with phone().websocket_connect(url, headers=PHONE_HEADERS) as socket:
        assert socket.receive_bytes() == b"screen"


def test_a_refused_frame_logs_one_event_and_not_the_frame(host, remote_ready, clock, logged):
    host.frames = [b"screen"]
    url = f"/api/terminals/s1/ws?ticket={phone_ticket(pair('dev-1', clock))}"
    bypass = json.dumps({"type": "set_mode", "mode": "bypassPermissions"})

    with phone().websocket_connect(url, headers=PHONE_HEADERS) as socket:
        assert socket.receive_bytes() == b"screen"
        socket.send_text(bypass)
        socket.receive_text()

    assert [e for e in events(logged) if e[0] == "terminal.frame_refused"] == [("terminal.frame_refused", "INFO", {})]
    assert "bypassPermissions" not in json.dumps(logged)


def test_a_paired_device_cannot_switch_a_session_to_ask_nothing(host, remote_ready, clock):
    host.frames = [b"screen"]
    url = f"/api/terminals/s1/ws?ticket={phone_ticket(pair('dev-1', clock))}"
    bypass = json.dumps({"type": "set_mode", "mode": "bypassPermissions"})
    plan = json.dumps({"type": "set_mode", "mode": "plan"})

    with phone().websocket_connect(url, headers=PHONE_HEADERS) as socket:
        assert socket.receive_bytes() == b"screen"
        socket.send_text(bypass)
        assert json.loads(socket.receive_text()) == {
            "type": "error",
            "message": terminal_service.PC_ONLY_MODE_MESSAGE,
        }
        socket.send_text(plan)

    assert host.connections[0].sent == [plan]


def test_a_local_viewer_can_switch_a_session_to_ask_nothing(host):
    host.frames = [b"screen"]
    url = f"/api/terminals/s1/ws?ticket={local_ticket()}"
    bypass = json.dumps({"type": "set_mode", "mode": "bypassPermissions"})

    with local().websocket_connect(url, headers=LOCAL_HEADERS) as socket:
        assert socket.receive_bytes() == b"screen"
        socket.send_text(bypass)

    assert host.connections[0].sent == [bypass]


def test_a_ticket_works_only_once(host):
    url = f"/api/terminals/s1/ws?ticket={local_ticket()}"
    with local().websocket_connect(url, headers=LOCAL_HEADERS):
        pass

    assert_refused(local(), url)


def test_an_expired_ticket_is_refused(host, clock):
    url = f"/api/terminals/s1/ws?ticket={local_ticket()}"
    clock.now += 31

    assert_refused(local(), url)
    assert host.connections == []


def test_a_missing_or_unknown_ticket_is_refused(host):
    assert_refused(local(), "/api/terminals/s1/ws")
    assert_refused(local(), "/api/terminals/s1/ws?ticket=nope")


def test_a_ticket_for_another_session_is_refused(host):
    host.add_session("s2")
    ticket = local_ticket("s2")

    assert_refused(local(), f"/api/terminals/s1/ws?ticket={ticket}")


def test_a_cross_origin_connection_is_refused_and_opens_no_host_connection(host):
    url = f"/api/terminals/s1/ws?ticket={local_ticket()}"

    assert_refused(local(), url, "http://evil.example")
    assert host.connections == []


def test_a_connection_without_an_origin_header_is_refused(host):
    url = f"/api/terminals/s1/ws?ticket={local_ticket()}"
    with pytest.raises(WebSocketDisconnect) as refused:
        with local().websocket_connect(url, headers={"host": "localhost"}):
            pass

    assert refused.value.code == POLICY_VIOLATION


def test_a_local_ticket_is_refused_on_a_non_local_connection(host, remote_ready):
    ticket = local_ticket()

    assert_refused(phone(), f"/api/terminals/s1/ws?ticket={ticket}", PHONE_ORIGIN)


def test_a_connection_to_an_unknown_session_is_refused(host):
    ticket = deps.terminal_tickets.issue("gone", "local")[0]

    assert_refused(local(), f"/api/terminals/gone/ws?ticket={ticket}")


def test_the_device_list_shows_the_sessions_a_device_has_open(host, remote_ready, clock):
    credential = pair("dev-1", clock)
    url = f"/api/terminals/s1/ws?ticket={phone_ticket(credential)}"

    with phone().websocket_connect(url, headers=PHONE_HEADERS):
        assert device_service.sessions_open_by("dev-1") == ["s1"]

    assert device_service.sessions_open_by("dev-1") == []


def test_remote_mode_turning_off_closes_remote_connections_but_not_local_or_the_session(host, remote_ready, clock):
    phone_url = f"/api/terminals/s1/ws?ticket={phone_ticket(pair('dev-1', clock))}"
    local_url = f"/api/terminals/s1/ws?ticket={local_ticket()}"
    with phone().websocket_connect(phone_url, headers=PHONE_HEADERS) as remote_socket:
        with local().websocket_connect(local_url, headers=LOCAL_HEADERS) as local_socket:
            deps.end_remote_session()

            assert json.loads(remote_socket.receive_text())["type"] == "closed"
            with pytest.raises(WebSocketDisconnect) as closed:
                remote_socket.receive_text()
            assert closed.value.code == NORMAL_CLOSE

            keys = json.dumps({"type": "input", "data": "x"})
            local_socket.send_text(keys)

    assert host.sessions["s1"]["status"] == "running"
    assert host.connections[0].closed
    assert keys in host.connections[1].sent


def test_the_closed_frame_names_the_reason(host, remote_ready, clock):
    url = f"/api/terminals/s1/ws?ticket={phone_ticket(pair('dev-1', clock))}"
    with phone().websocket_connect(url, headers=PHONE_HEADERS) as socket:
        deps.end_remote_session()

        assert json.loads(socket.receive_text()) == {"type": "closed", "reason": "Remote mode turned off"}


def test_a_revoke_closes_that_devices_connections_only(host, remote_ready, clock):
    first = pair("dev-1", clock)
    second = pair("dev-2", clock)
    first_url = f"/api/terminals/s1/ws?ticket={phone_ticket(first)}"
    second_url = f"/api/terminals/s1/ws?ticket={phone_ticket(second)}"
    with phone().websocket_connect(first_url, headers=PHONE_HEADERS) as first_socket:
        with phone().websocket_connect(second_url, headers=PHONE_HEADERS) as second_socket:
            assert local().delete("/api/devices/dev-1").status_code == 200

            assert json.loads(first_socket.receive_text())["type"] == "closed"
            with pytest.raises(WebSocketDisconnect):
                first_socket.receive_text()

            keys = json.dumps({"type": "input", "data": "y"})
            second_socket.send_text(keys)

    assert host.sessions["s1"]["status"] == "running"
    assert host.connections[0].closed
    assert keys in host.connections[1].sent


def test_the_relay_passes_a_heartbeat_frame_from_the_host_unchanged(host):
    heartbeat = json.dumps({"type": "heartbeat"})
    host.frames = [heartbeat]
    url = f"/api/terminals/s1/ws?ticket={local_ticket()}"

    with local().websocket_connect(url, headers=LOCAL_HEADERS) as socket:
        assert socket.receive_text() == heartbeat


def test_the_relay_passes_a_send_with_an_id_to_the_host_and_the_sent_and_error_frames_back_unchanged(host):
    send = json.dumps({"type": "send", "id": "m1", "text": "Mock message"})
    sent = json.dumps({"type": "sent", "id": "m1"})
    failed = json.dumps({"type": "error", "message": "claude did not accept the send", "id": "m2"})
    host.frames = [sent, failed]
    url = f"/api/terminals/s1/ws?ticket={local_ticket()}"

    with local().websocket_connect(url, headers=LOCAL_HEADERS) as socket:
        socket.send_text(send)
        assert socket.receive_text() == sent
        assert socket.receive_text() == failed

    assert host.connections[0].sent == [send]
