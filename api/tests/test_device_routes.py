"""The /api/devices routes: pairing, the PC-only decisions, revoking and proofs."""

import json

import pytest
from fastapi.testclient import TestClient
from log_events import events

from app import deps
from app import main as app_main
from app.domain.device_pairing import Challenges, DeviceCredentials, PairRequests
from app.domain.pending_decisions import PendingDecisions
from app.services import device_service, terminal_service
from tests.test_device_pairing import Clock, make_key, sign

TOKEN = "s3cret-token-value_0123456789"


def _local():
    return TestClient(
        app_main.app, base_url="http://localhost", client=("127.0.0.1", 50000), headers={"X-Requested-With": "ledger"}
    )


def _phone(device_credential=None, token=True):
    headers = {"X-Requested-With": "ledger"}
    if token:
        headers["Authorization"] = f"Bearer {TOKEN}"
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
    monkeypatch.setattr(device_service, "_revoke_listeners", [])
    monkeypatch.setattr(device_service, "_stores", {})
    monkeypatch.setenv("LEDGER_DEVICES_PATH", str(tmp_path / "devices.json"))


def request_pairing(name="Phone"):
    private, jwk = make_key()
    response = _phone().post("/api/devices/pair-requests", json={"name": name, "public_key_jwk": jwk})
    return private, response.json()


def pair(name="Phone"):
    """Pair a new device through the routes; returns (private key, device id)."""
    private, created = request_pairing(name)
    approved = _local().post(f"/api/devices/pair-requests/{created['id']}/approve")
    assert approved.status_code == 200
    return private, approved.json()["id"]


def credential_for(private, device_id):
    client = _phone()
    nonce = client.get("/api/devices/challenge").json()["nonce"]
    body = {"device_id": device_id, "nonce": nonce, "signature": sign(private, nonce)}
    response = client.post("/api/devices/proof", json=body)
    assert response.status_code == 200
    return response.json()["credential"]


def proof_body(private, device_id, nonce):
    return {"device_id": device_id, "nonce": nonce, "signature": sign(private, nonce)}


def test_a_phone_with_the_token_creates_a_pair_request_with_a_short_code():
    _, body = request_pairing()

    assert body["status"] == "pending" and len(body["short_code"]) == 6 and body["device_id"] is None


def test_a_pair_request_without_the_token_is_unauthorized():
    _, jwk = make_key()

    response = _phone(token=False).post("/api/devices/pair-requests", json={"name": "P", "public_key_jwk": jwk})

    assert response.status_code == 401


def test_a_private_key_in_a_pair_request_is_rejected():
    _, jwk = make_key()

    response = _phone().post("/api/devices/pair-requests", json={"name": "P", "public_key_jwk": {**jwk, "d": "x"}})

    assert response.status_code == 422


def test_remote_approval_is_refused_even_with_a_device_credential():
    private, device_id = pair()
    credential = credential_for(private, device_id)
    _, created = request_pairing("Other")

    for action in ("approve", "reject"):
        response = _phone(credential).post(f"/api/devices/pair-requests/{created['id']}/{action}")
        assert response.status_code == 403

    assert [d["id"] for d in _local().get("/api/devices").json()["devices"]] == [device_id]
    assert _phone().get(f"/api/devices/pair-requests/{created['id']}").json()["status"] == "pending"


def test_the_waiting_device_learns_its_id_once_approved():
    _, created = request_pairing()
    _local().post(f"/api/devices/pair-requests/{created['id']}/approve")

    polled = _phone().get(f"/api/devices/pair-requests/{created['id']}").json()

    assert polled["status"] == "approved" and polled["device_id"]


def test_a_rejected_request_pairs_nothing():
    _, created = request_pairing()

    assert _local().post(f"/api/devices/pair-requests/{created['id']}/reject").status_code == 200

    assert _phone().get(f"/api/devices/pair-requests/{created['id']}").json()["status"] == "rejected"
    assert _local().get("/api/devices").json()["devices"] == []


def test_an_expired_pair_request_cannot_be_approved(clock):
    _, created = request_pairing()
    clock.now += 601

    assert _local().post(f"/api/devices/pair-requests/{created['id']}/approve").status_code == 404


def test_the_local_list_shows_devices_and_pending_requests():
    pair("Phone")
    request_pairing("Tablet")

    body = _local().get("/api/devices").json()

    assert [d["name"] for d in body["devices"]] == ["Phone"]
    assert body["devices"][0]["sessions"] == []
    assert [r["name"] for r in body["pending"]] == ["Tablet"]
    assert "public_key_jwk" not in body["devices"][0]


def test_a_remote_list_needs_a_device_credential_and_hides_pending():
    private, device_id = pair()

    assert _phone().get("/api/devices").status_code == 403
    body = _phone(credential_for(private, device_id)).get("/api/devices").json()

    assert [d["id"] for d in body["devices"]] == [device_id] and body["pending"] == []


def test_a_valid_signature_returns_a_credential():
    private, device_id = pair()
    client = _phone()
    nonce = client.get("/api/devices/challenge").json()["nonce"]

    response = client.post("/api/devices/proof", json=proof_body(private, device_id, nonce))

    assert response.status_code == 200
    assert response.json()["credential"] and response.json()["expires_at"] > 1000


def test_a_replayed_nonce_is_refused():
    private, device_id = pair()
    client = _phone()
    body = proof_body(private, device_id, client.get("/api/devices/challenge").json()["nonce"])
    assert client.post("/api/devices/proof", json=body).status_code == 200

    assert client.post("/api/devices/proof", json=body).status_code == 403


def test_a_wrong_signature_is_refused_and_uses_up_the_nonce():
    private, device_id = pair()
    stranger, _ = make_key()
    client = _phone()
    nonce = client.get("/api/devices/challenge").json()["nonce"]

    bad = client.post("/api/devices/proof", json=proof_body(stranger, device_id, nonce))
    retry = client.post("/api/devices/proof", json=proof_body(private, device_id, nonce))

    assert bad.status_code == 403 and retry.status_code == 403


def test_an_expired_challenge_is_refused(clock):
    private, device_id = pair()
    client = _phone()
    nonce = client.get("/api/devices/challenge").json()["nonce"]
    clock.now += 61

    assert client.post("/api/devices/proof", json=proof_body(private, device_id, nonce)).status_code == 403


def test_a_request_with_a_proof_updates_last_seen(clock):
    private, device_id = pair()
    credential = credential_for(private, device_id)
    clock.now += 500

    _phone(credential).get("/api/devices")

    assert _local().get("/api/devices").json()["devices"][0]["last_seen"] == 1500.0


def test_the_proof_itself_updates_last_seen(clock):
    private, device_id = pair()
    clock.now += 300

    credential_for(private, device_id)

    assert _local().get("/api/devices").json()["devices"][0]["last_seen"] == 1300.0


def test_a_device_revoking_another_device_is_refused():
    private, device_id = pair("One")
    _, other_id = pair("Two")
    credential = credential_for(private, device_id)

    assert _phone(credential).delete(f"/api/devices/{other_id}").status_code == 403

    assert len(_local().get("/api/devices").json()["devices"]) == 2


def test_a_device_can_revoke_itself_and_its_credential_stops_working():
    private, device_id = pair()
    credential = credential_for(private, device_id)

    assert _phone(credential).delete(f"/api/devices/{device_id}").status_code == 200

    assert _local().get("/api/devices").json()["devices"] == []
    assert _phone(credential).get("/api/devices").status_code == 403


def test_a_phone_without_a_credential_cannot_revoke():
    _, device_id = pair()

    assert _phone().delete(f"/api/devices/{device_id}").status_code == 403


def test_the_pc_revokes_any_device_and_listeners_hear_about_it():
    private, device_id = pair()
    credential = credential_for(private, device_id)
    heard = []
    device_service.on_revoke(heard.append)

    assert _local().delete(f"/api/devices/{device_id}").status_code == 200

    assert heard == [device_id]
    assert _phone(credential).get("/api/devices").status_code == 403
    client = _phone()
    nonce = client.get("/api/devices/challenge").json()["nonce"]
    assert client.post("/api/devices/proof", json=proof_body(private, device_id, nonce)).status_code == 403


def test_revoking_a_device_switches_off_the_auto_approve_it_set_and_leaves_others_on():
    terminal_service.connect_device_events()
    _, revoked_id = pair("Phone")
    _, other_id = pair("Tablet")
    deps.decisions.set_remote_mode(True, 8 * 3600)
    deps.decisions.set_auto_approve("s-revoked", True, revoked_id)
    deps.decisions.set_auto_approve("s-other", True, other_id)
    deps.decisions.set_auto_approve("s-pc", True)

    assert _local().delete(f"/api/devices/{revoked_id}").status_code == 200

    assert deps.decisions.auto_approve_enabled("s-revoked") is False
    assert deps.decisions.auto_approve_enabled("s-other") is True
    assert deps.decisions.auto_approve_enabled("s-pc") is True


def test_revoking_an_unknown_device_is_not_found():
    assert _local().delete("/api/devices/nope").status_code == 404


def test_pairings_survive_a_restart_and_prove_again(monkeypatch):
    private, device_id = pair()
    monkeypatch.setattr(device_service, "_stores", {})
    monkeypatch.setattr(deps, "device_credentials", DeviceCredentials())

    assert credential_for(private, device_id)


def test_resolve_credential_helper_returns_the_device_id():
    private, device_id = pair()
    credential = credential_for(private, device_id)

    assert device_service.resolve_credential(credential) == device_id
    assert device_service.resolve_credential("bogus") is None
    assert device_service.resolve_credential(None) is None


def device_events(logged):
    return [item for item in events(logged) if item[0] and item[0].startswith("device_pairing.")]


def test_a_pairing_request_is_logged_with_its_id_and_never_its_code(logged):
    _, created = request_pairing()

    assert device_events(logged) == [("device_pairing.request", "INFO", {"pairing_id": created["id"]})]
    assert len(created["short_code"]) == 6
    assert created["short_code"] not in json.dumps(logged)


def test_approving_and_revoking_are_each_logged_once_with_identifiers(logged):
    _, created = request_pairing()
    approved = _local().post(f"/api/devices/pair-requests/{created['id']}/approve").json()
    _local().delete(f"/api/devices/{approved['id']}")

    assert device_events(logged) == [
        ("device_pairing.request", "INFO", {"pairing_id": created["id"]}),
        ("device_pairing.approve", "INFO", {"pairing_id": created["id"], "device_id": approved["id"]}),
        ("device_pairing.revoke", "INFO", {"device_id": approved["id"]}),
    ]
    assert created["short_code"] not in json.dumps(logged)


def test_rejecting_is_logged_once_with_the_request_id(logged):
    _, created = request_pairing()
    _local().post(f"/api/devices/pair-requests/{created['id']}/reject")

    assert device_events(logged)[1:] == [("device_pairing.reject", "INFO", {"pairing_id": created["id"]})]
    assert created["short_code"] not in json.dumps(logged)


def test_a_refused_pairing_decision_or_revoke_logs_no_success_event(logged):
    _, created = request_pairing()
    _local().post("/api/devices/pair-requests/nope/approve")
    _local().post("/api/devices/pair-requests/nope/reject")
    _phone().post(f"/api/devices/pair-requests/{created['id']}/approve")
    _local().delete("/api/devices/nope")

    assert [event for event, _severity, _attributes in device_events(logged)] == ["device_pairing.request"]


def test_a_second_decision_on_the_same_request_logs_nothing_more(logged):
    _, created = request_pairing()
    _local().post(f"/api/devices/pair-requests/{created['id']}/approve")
    _local().post(f"/api/devices/pair-requests/{created['id']}/approve")
    _local().post(f"/api/devices/pair-requests/{created['id']}/reject")

    names = [event for event, _severity, _attributes in device_events(logged)]
    assert names == ["device_pairing.request", "device_pairing.approve"]


def test_a_refused_proof_logs_one_warning_without_device_or_nonce(logged):
    private, device_id = pair()
    stranger, _ = make_key()
    client = _phone()
    nonce = client.get("/api/devices/challenge").json()["nonce"]
    logged.clear()

    client.post("/api/devices/proof", json=proof_body(stranger, device_id, nonce))

    assert device_events(logged) == [("device_pairing.proof_refused", "WARNING", {"result": "refused"})]
    assert nonce not in json.dumps(logged) and device_id not in json.dumps(logged)


def test_a_valid_proof_logs_no_event(logged):
    private, device_id = pair()
    logged.clear()

    credential_for(private, device_id)

    assert device_events(logged) == []
