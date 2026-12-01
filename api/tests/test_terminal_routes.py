"""The /api/terminals HTTP routes and the `terminal_id` on /api/live, against a fake session host."""

from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app import deps
from app import main as app_main
from app.domain.device_pairing import Challenges, DeviceCredentials, PairRequests
from app.domain.live_snapshot import LiveSnapshot
from app.domain.pending_decisions import PendingDecisions
from app.domain.start_targets import StartTarget
from app.domain.terminal_tickets import TerminalTickets
from app.infra.terminal_host_client import TerminalHostUnavailableError, TerminalSpawnFailedError
from app.repositories.claude_sessions import ClaudeSession
from app.repositories.device_store import Device
from app.services import device_service, terminal_target_service
from tests.test_device_pairing import Clock

TOKEN = "s3cret-token-value_0123456789"
TARGET = StartTarget(id="aaaaaaaaaaaaaaaa", path="C:\\repos\\app", label="app", kind="project",
                     project_path="C:\\repos\\app", guard_root="C:\\repos\\app")


def local():
    return TestClient(
        app_main.app, base_url="http://localhost", client=("127.0.0.1", 50000), headers={"X-Requested-With": "ledger"}
    )


def phone(device_credential=None):
    headers = {"X-Requested-With": "ledger", "Authorization": f"Bearer {TOKEN}"}
    if device_credential:
        headers["X-Ledger-Device"] = device_credential
    return TestClient(
        app_main.app, base_url="http://192.168.1.20:8501", client=("192.168.1.50", 5000), headers=headers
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
    monkeypatch.setattr(device_service, "clock", clock)
    monkeypatch.setattr(device_service, "_stores", {})
    monkeypatch.setenv("LEDGER_DEVICES_PATH", str(tmp_path / "devices.json"))
    monkeypatch.setattr(terminal_target_service, "list_targets", lambda: [TARGET])


@pytest.fixture
def host():
    return deps.terminal_host


@pytest.fixture
def remote_ready(monkeypatch):
    monkeypatch.setattr(deps, "access_token", TOKEN)
    deps.decisions.set_remote_mode(True, 8 * 3600)


@pytest.fixture
def paired_credential(clock):
    """A paired device with a live credential; returns (device id, credential)."""
    device_service._store().save(Device("dev-1", "Phone", {}, clock(), clock()))
    credential, _ = deps.device_credentials.issue("dev-1")
    return "dev-1", credential


def test_an_unpaired_remote_device_is_refused_and_nothing_starts(remote_ready, host):
    response = phone().post("/api/terminals", json={"target_id": TARGET.id})

    assert response.status_code == 403
    assert host.started == []


def test_every_terminal_route_refuses_an_unpaired_remote_device(remote_ready, host):
    host.add_session("s1")
    client = phone()

    statuses = [
        client.get("/api/terminals/targets").status_code,
        client.get("/api/terminals").status_code,
        client.delete("/api/terminals/s1").status_code,
        client.post("/api/terminals/s1/ticket").status_code,
    ]

    assert statuses == [403, 403, 403, 403]
    assert host.sessions["s1"]["status"] == "running"


def test_a_paired_device_is_refused_while_remote_mode_is_not_ready(monkeypatch, paired_credential, host):
    monkeypatch.setattr(deps, "access_token", TOKEN)  # the token exists but the gateway is not ready yet
    response = phone(paired_credential[1]).post("/api/terminals", json={"target_id": TARGET.id})

    assert response.status_code == 403
    assert host.started == []


def test_a_paired_device_starts_a_session_and_is_recorded_as_its_starter(remote_ready, paired_credential, host):
    response = phone(paired_credential[1]).post(
        "/api/terminals", json={"target_id": TARGET.id, "cols": 100, "rows": 30}
    )

    assert response.status_code == 200
    assert host.started[0]["started_by"] == "dev-1"
    assert host.started[0]["target"]["path"] == TARGET.path
    assert (host.started[0]["cols"], host.started[0]["rows"]) == (100, 30)


def test_a_raw_path_in_the_start_body_is_refused(host):
    for body in ({"target_id": TARGET.id, "path": "C:\\Windows"}, {"target_id": TARGET.id, "cwd": "C:\\"}):
        assert local().post("/api/terminals", json=body).status_code == 422

    assert host.started == []


def test_a_start_without_a_target_id_is_refused(host):
    assert local().post("/api/terminals", json={"path": "C:\\Windows"}).status_code == 422
    assert host.started == []


def test_a_local_start_works_with_remote_mode_off(host):
    response = local().post("/api/terminals", json={"target_id": TARGET.id})

    assert response.status_code == 200
    assert response.json()["id"] == "session-1"
    assert host.started[0]["started_by"] == "local"


def test_an_unknown_target_id_is_404_and_starts_nothing(host):
    response = local().post("/api/terminals", json={"target_id": "ffffffffffffffff"})

    assert response.status_code == 404
    assert host.started == []


def test_the_fifth_start_is_409_with_a_limit_message(host):
    client = local()
    for _ in range(4):
        assert client.post("/api/terminals", json={"target_id": TARGET.id}).status_code == 200

    response = client.post("/api/terminals", json={"target_id": TARGET.id})

    assert response.status_code == 409
    assert "limit" in response.json()["detail"]
    assert len(host.started) == 4


def test_an_unreachable_host_is_503(host):
    host.fail_with = TerminalHostUnavailableError("no host")

    assert local().post("/api/terminals", json={"target_id": TARGET.id}).status_code == 503


def test_a_spawn_failure_is_500_with_a_message(host):
    host.fail_with = TerminalSpawnFailedError("claude not found")

    response = local().post("/api/terminals", json={"target_id": TARGET.id})

    assert response.status_code == 500
    assert "claude not found" in response.json()["detail"]


def test_targets_lists_what_the_server_offers_locally_with_remote_mode_off():
    response = local().get("/api/terminals/targets")

    assert response.json()["targets"] == [
        {"id": TARGET.id, "label": "app", "kind": "project", "path": TARGET.path, "project_path": TARGET.project_path}
    ]


def test_the_list_shows_portal_sessions(host):
    host.add_session("s1")

    assert [s["id"] for s in local().get("/api/terminals").json()["sessions"]] == ["s1"]


def test_ending_a_session_marks_it_exited_and_an_unknown_one_is_404(host):
    host.add_session("s1")

    assert local().delete("/api/terminals/s1").json()["status"] == "exited"
    assert local().delete("/api/terminals/nope").status_code == 404


def test_a_paired_device_gets_a_ticket_bound_to_itself(remote_ready, paired_credential, host):
    host.add_session("s1")

    body = phone(paired_credential[1]).post("/api/terminals/s1/ticket").json()

    assert deps.terminal_tickets.redeem(body["ticket"], "s1") == "dev-1"
    assert body["expires_at"] == pytest.approx(1030.0)


def test_a_local_ticket_is_bound_to_local(host):
    host.add_session("s1")

    body = local().post("/api/terminals/s1/ticket").json()

    assert deps.terminal_tickets.redeem(body["ticket"], "s1") == "local"


def test_a_ticket_for_an_unknown_session_is_404(host):
    assert local().post("/api/terminals/nope/ticket").status_code == 404


def _live_session(session_id):
    return ClaudeSession(
        pid=1, session_id=session_id, cwd="/x/proj", name="n", status="busy", kind="interactive",
        entrypoint="cli", version="2.0", started_at=datetime(2026, 1, 1, 9), updated_at=datetime(2026, 1, 1, 10),
        status_updated_at=None, raw={}, project="proj",
    )


@pytest.fixture
def live(monkeypatch):
    snapshot = LiveSnapshot(
        load_sessions=lambda: [_live_session("portal-1"), _live_session("own-terminal")],
        live_context=lambda sid, cwd: None,
        git_branches=lambda ids: {},
    )
    monkeypatch.setattr(deps, "live", snapshot)


def test_a_live_item_run_by_a_portal_session_carries_terminal_id(live, host):
    host.add_session("portal-1")

    items = {i["session_id"]: i for i in local().get("/api/live").json()["sessions"]}

    assert items["portal-1"]["terminal_id"] == "portal-1"
    assert "terminal_id" not in items["own-terminal"]


def test_an_exited_portal_session_gives_no_terminal_id(live, host):
    host.add_session("portal-1", status="exited")

    items = {i["session_id"]: i for i in local().get("/api/live").json()["sessions"]}

    assert "terminal_id" not in items["portal-1"]


def test_the_live_list_never_starts_the_host_and_survives_a_host_error(live, host):
    host.add_session("portal-1")
    host.if_running_fails = True

    response = local().get("/api/live")

    assert response.status_code == 200
    assert all("terminal_id" not in i for i in response.json()["sessions"])
    assert host.ensure_host_calls == 0
