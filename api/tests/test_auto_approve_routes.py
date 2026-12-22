"""POST /api/sessions/{id}/auto-approve: only the PC may switch it."""

import pytest
from fastapi.testclient import TestClient
from log_events import events

from app import deps
from app import main as app_main
from app.domain.live_snapshot import LiveSnapshot
from app.domain.pending_decisions import PendingDecisions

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


def phone():
    headers = {"X-Requested-With": "ledger", "Authorization": f"Bearer {TOKEN}"}
    return TestClient(
        app_main.app, base_url="http://192.168.1.20:8501", client=("192.168.1.50", 5000), headers=headers
    )


@pytest.fixture(autouse=True)
def state(monkeypatch):
    monkeypatch.setattr(deps, "decisions", PendingDecisions())
    monkeypatch.setattr(deps, "access_token", TOKEN)
    monkeypatch.setattr(deps, "live", LiveSnapshot(load_sessions=lambda: [FakeSession()]))


def test_the_pc_switches_it_on_and_off():
    on = local().post(URL, json=ON)
    assert on.status_code == 200
    assert on.json() == {"auto_approve": True}

    off = local().post(URL, json={"enabled": False})
    assert off.json() == {"auto_approve": False}


def test_a_remote_request_with_the_token_is_refused_and_nothing_changes():
    deps.decisions.set_remote_mode(True, 3600)

    response = phone().post(URL, json=ON)

    assert response.status_code == 403
    assert deps.decisions.auto_approve_enabled("s1") is False


def test_a_remote_request_cannot_switch_off_what_the_pc_set():
    local().post(URL, json=ON)
    deps.decisions.set_remote_mode(True, 3600)

    response = phone().post(URL, json={"enabled": False})

    assert response.status_code == 403
    assert deps.decisions.auto_approve_enabled("s1") is True


def test_a_remote_request_with_an_old_device_header_is_still_refused():
    deps.decisions.set_remote_mode(True, 3600)

    response = phone().post(URL, json=ON, headers={"X-Ledger-Device": "an-old-credential"})

    assert response.status_code == 403
    assert deps.decisions.auto_approve_enabled("s1") is False


def auto_approve_events(logged):
    return [item for item in events(logged) if item[0] and item[0].startswith("auto_approve.")]


def test_a_switch_by_the_pc_is_logged_once_and_a_refused_one_not_at_all(logged):
    deps.decisions.set_remote_mode(True, 3600)

    phone().post(URL, json=ON)  # refused
    local().post(URL, json=ON)

    assert auto_approve_events(logged) == [("auto_approve.set", "INFO", {"session": "s1", "enabled": True})]
