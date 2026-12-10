"""The /api/mcp-keys routes: local only, create shows the key once."""

import json

import pytest
from fastapi.testclient import TestClient

from app import deps
from app import main as app_main
from app.domain.device_pairing import DeviceCredentials
from app.services import mcp_key_service
from log_events import events, named

TOKEN = "s3cret-token-value_0123456789"


def _local():
    return TestClient(
        app_main.app, base_url="http://localhost", client=("127.0.0.1", 50000), headers={"X-Requested-With": "ledger"}
    )


def _remote(bearer=TOKEN, extra=None):
    headers = {"X-Requested-With": "ledger", "Authorization": f"Bearer {bearer}", **(extra or {})}
    return TestClient(
        app_main.app, base_url="http://192.168.1.20:8501", client=("192.168.1.50", 5000), headers=headers
    )


@pytest.fixture(autouse=True)
def state(monkeypatch):
    monkeypatch.setattr(deps, "access_token", TOKEN)
    monkeypatch.setattr(deps, "device_credentials", DeviceCredentials())
    monkeypatch.setattr(mcp_key_service, "_stores", {})
    monkeypatch.setattr(mcp_key_service, "_cache", None)
    monkeypatch.setattr(mcp_key_service, "_last_persisted", {})


def test_local_create_list_and_revoke_work():
    created = _local().post("/api/mcp-keys", json={"name": "laptop"})

    assert created.status_code == 200
    body = created.json()
    assert body["key"].startswith("lk_")
    assert (body["name"], body["last_used"]) == ("laptop", None)

    listed = _local().get("/api/mcp-keys")
    assert listed.status_code == 200
    assert [key["id"] for key in listed.json()["keys"]] == [body["id"]]
    assert "key" not in listed.json()["keys"][0]
    assert "hash" not in listed.json()["keys"][0]

    assert _local().delete(f"/api/mcp-keys/{body['id']}").status_code == 200
    assert _local().get("/api/mcp-keys").json() == {"keys": []}


def test_a_duplicate_or_empty_name_is_refused_and_creates_nothing():
    assert _local().post("/api/mcp-keys", json={"name": "laptop"}).status_code == 200

    assert _local().post("/api/mcp-keys", json={"name": "Laptop"}).status_code == 422
    assert _local().post("/api/mcp-keys", json={"name": " "}).status_code == 422

    assert len(_local().get("/api/mcp-keys").json()["keys"]) == 1


def test_revoking_an_unknown_id_is_404():
    assert _local().delete("/api/mcp-keys/nope").status_code == 404


def test_a_non_local_request_with_the_token_gets_403_on_every_route():
    assert _remote().get("/api/mcp-keys").status_code == 403
    assert _remote().post("/api/mcp-keys", json={"name": "x"}).status_code == 403
    assert _remote().delete("/api/mcp-keys/abc").status_code == 403
    assert _local().get("/api/mcp-keys").json() == {"keys": []}


def test_a_non_local_request_with_a_device_credential_gets_403():
    credential, _ = deps.device_credentials.issue("device-1")
    client = _remote(extra={"X-Ledger-Device": credential})

    assert client.get("/api/mcp-keys").status_code == 403
    assert client.post("/api/mcp-keys", json={"name": "x"}).status_code == 403
    assert _local().get("/api/mcp-keys").json() == {"keys": []}


def test_a_non_local_request_with_an_mcp_key_is_refused_and_creates_or_lists_nothing():
    # A key is accepted only at /api/mcp, so anywhere else it fails the access-token check (401).
    _, value = mcp_key_service.create("laptop")
    client = _remote(bearer=value)

    assert client.get("/api/mcp-keys").status_code == 401
    assert client.post("/api/mcp-keys", json={"name": "other"}).status_code == 401
    assert [key["name"] for key in _local().get("/api/mcp-keys").json()["keys"]] == ["laptop"]


# ------------------------------------------------ the log: ids yes, key values and hashes never


def key_events(logged):
    return [item for item in events(logged) if item[0] and item[0].startswith("mcp_key.")]


def test_creating_and_revoking_a_key_are_each_logged_once_with_its_id_and_never_its_value(logged):
    created = _local().post("/api/mcp-keys", json={"name": "laptop"}).json()
    _local().delete(f"/api/mcp-keys/{created['id']}")

    assert key_events(logged) == [
        ("mcp_key.create", "INFO", {"id": created["id"]}),
        ("mcp_key.revoke", "INFO", {"id": created["id"]}),
    ]
    assert created["key"] not in json.dumps(logged)
    assert mcp_key_service._hash(created["key"]) not in json.dumps(logged)


def test_the_logged_id_is_not_masked(logged):
    created = _local().post("/api/mcp-keys", json={"name": "laptop"}).json()

    (line,) = named(logged, "mcp_key.create")

    assert line["attributes"]["id"] == created["id"] != "***"


def test_a_refused_create_or_revoke_logs_no_success_event(logged):
    _local().post("/api/mcp-keys", json={"name": "laptop"})
    logged.clear()

    assert _local().post("/api/mcp-keys", json={"name": "Laptop"}).status_code == 422
    assert _local().post("/api/mcp-keys", json={"name": " "}).status_code == 422
    assert _local().delete("/api/mcp-keys/nope").status_code == 404
    assert _remote().post("/api/mcp-keys", json={"name": "x"}).status_code == 403

    assert key_events(logged) == []
