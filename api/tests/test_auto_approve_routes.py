"""POST /api/sessions/{id}/auto-approve: who may switch it, against fakes for the devices and sessions."""

import pytest
from fastapi.testclient import TestClient
from log_events import events

from app import deps
from app import main as app_main
from app.domain.device_pairing import Challenges, DeviceCredentials, PairRequests
from app.domain.live_snapshot import LiveSnapshot
from app.domain.pending_decisions import PendingDecisions
from app.repositories.device_store import Device
from app.services import device_service
from tests.test_device_pairing import Clock

TOKEN = "s3cret-token-value_0123456789"
URL = "/api/sessions/s1/auto-approve"
ON = {"enabled": True}


class FakeSession:
    session_id = "s1"
    cwd = "/h/alpha"
    pid = 7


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
    monkeypatch.setattr(deps, "access_token", TOKEN)
    monkeypatch.setattr(deps, "pair_requests", PairRequests(clock=clock))
    monkeypatch.setattr(deps, "challenges", Challenges(clock=clock))
    monkeypatch.setattr(deps, "device_credentials", DeviceCredentials(clock=clock))
    monkeypatch.setattr(device_service, "clock", clock)
    monkeypatch.setattr(device_service, "_stores", {})
    monkeypatch.setenv("LEDGER_DEVICES_PATH", str(tmp_path / "devices.json"))
    monkeypatch.setattr(deps, "live", LiveSnapshot(load_sessions=lambda: [FakeSession()]))


@pytest.fixture
def paired_credential(clock):
    """A paired device with a live credential; returns (device id, credential)."""
    device_service._store().save(Device("dev-1", "Phone", {}, clock(), clock()))
    credential, _ = deps.device_credentials.issue("dev-1")
    return "dev-1", credential


def test_the_pc_switches_it_on_and_records_no_owner():
    response = local().post(URL, json=ON)

    assert response.status_code == 200
    assert response.json() == {"auto_approve": True}
    assert deps.decisions.auto_approve_owner("s1") is None


def test_a_paired_device_with_a_proof_switches_it_on_and_owns_it(paired_credential):
    deps.decisions.set_remote_mode(True, 3600)

    response = phone(paired_credential[1]).post(URL, json=ON)

    assert response.status_code == 200
    assert deps.decisions.auto_approve_owner("s1") == "dev-1"


def test_a_token_without_a_proof_is_refused_and_nothing_changes():
    deps.decisions.set_remote_mode(True, 3600)

    response = phone().post(URL, json=ON)

    assert response.status_code == 403
    assert response.json()["detail"] == "this device is not paired or has not proven its key"
    assert deps.decisions.auto_approve_enabled("s1") is False


def test_a_proof_while_remote_mode_is_off_is_refused_and_nothing_changes(paired_credential):
    response = phone(paired_credential[1]).post(URL, json=ON)

    assert response.status_code == 403
    assert response.json()["detail"] == "Remote mode is not ready"
    assert deps.decisions.auto_approve_enabled("s1") is False


def test_an_unknown_device_is_refused_and_nothing_changes():
    deps.decisions.set_remote_mode(True, 3600)

    response = phone("not-a-credential-anyone-issued").post(URL, json=ON)

    assert response.status_code == 403
    assert deps.decisions.auto_approve_enabled("s1") is False


def auto_approve_events(logged):
    return [item for item in events(logged) if item[0] and item[0].startswith("auto_approve.")]


def test_a_switch_by_a_paired_device_is_logged_once_and_a_refused_one_not_at_all(paired_credential, logged):
    deps.decisions.set_remote_mode(True, 3600)

    phone().post(URL, json=ON)  # no proof: refused
    phone(paired_credential[1]).post(URL, json=ON)

    assert auto_approve_events(logged) == [("auto_approve.set", "INFO", {"session": "s1", "enabled": True})]


def test_a_refused_device_cannot_switch_off_what_the_pc_set():
    local().post(URL, json=ON)
    deps.decisions.set_remote_mode(True, 3600)

    response = phone().post(URL, json={"enabled": False})

    assert response.status_code == 403
    assert deps.decisions.auto_approve_enabled("s1") is True
