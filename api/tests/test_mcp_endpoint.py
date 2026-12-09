import json
import logging

import pytest
from fastapi.testclient import TestClient

from app import deps, main as app_main
from app.mcp import server as mcp_server
from app.services import mcp_key_service

HEADERS = {
    "X-Requested-With": "ledger",
    "Content-Type": "application/json",
    "Accept": "application/json, text/event-stream",
}
INITIALIZE = {
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
        "protocolVersion": "2025-06-18",
        "capabilities": {},
        "clientInfo": {"name": "test", "version": "0"},
    },
}


@pytest.fixture
def client(isolated_db):
    """A local client; entering it runs the app's lifespan, which starts the MCP session manager."""
    with TestClient(
        app_main.create_app(),
        base_url="http://localhost",
        client=("127.0.0.1", 50000),
    ) as running:
        yield running


def _post(client, body):
    return client.post("/api/mcp", json=body, headers=HEADERS, follow_redirects=False)


def test_initialize_succeeds_without_a_redirect(client):
    response = _post(client, INITIALIZE)
    assert response.status_code == 200
    assert response.json()["result"]["serverInfo"]["name"] == "The Ledger"


def test_tools_list_succeeds(client):
    response = _post(client, {"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    assert response.status_code == 200
    assert isinstance(response.json()["result"]["tools"], list)


def test_the_endpoint_serves_after_the_same_app_starts_a_second_time(isolated_db):
    app = app_main.create_app()
    for _ in range(2):
        with TestClient(app, base_url="http://localhost", client=("127.0.0.1", 50000)) as running:
            assert _post(running, INITIALIZE).status_code == 200


def test_the_endpoint_answers_503_while_the_app_is_not_running(isolated_db):
    not_started = TestClient(app_main.create_app(), base_url="http://localhost", client=("127.0.0.1", 50000))
    assert _post(not_started, INITIALIZE).status_code == 503


def test_a_lan_host_is_not_refused_by_the_sdk(client):
    response = client.post(
        "/api/mcp", json=INITIALIZE, headers={**HEADERS, "Host": "192.168.1.20:8501"}
    )
    assert response.status_code != 421


# ------------------------------------------------ who may call /api/mcp

TOKEN = "s3cret-token-value_0123456789"
LAN_HOST = "http://192.168.1.20:8501"


@pytest.fixture
def keys(monkeypatch):
    """A fresh key store, and a first key's value."""
    monkeypatch.setattr(mcp_key_service, "_stores", {})
    monkeypatch.setattr(mcp_key_service, "_cache", None)
    monkeypatch.setattr(mcp_key_service, "_last_persisted", {})
    return mcp_key_service


@pytest.fixture
def remote_app(isolated_db):
    """A non-loopback client, as another device on the LAN would be. Starts the app's lifespan."""
    with TestClient(app_main.create_app(), base_url=LAN_HOST, client=("192.168.1.50", 5000)) as running:
        yield running


def _bearer(value):
    return {"Authorization": f"Bearer {value}"}


def test_local_with_no_key_is_served(client):
    assert _post(client, INITIALIZE).status_code == 200


def test_local_with_a_non_loopback_host_gets_403(client):
    response = client.post("/api/mcp", json=INITIALIZE, headers={**HEADERS, "Host": "evil.example"})
    assert response.status_code == 403


def test_remote_with_a_valid_key_is_served_while_remote_mode_is_on(remote_app, keys, monkeypatch):
    _, value = keys.create("laptop")
    monkeypatch.setattr(deps, "access_token", TOKEN)
    response = remote_app.post("/api/mcp", json=INITIALIZE, headers={**HEADERS, **_bearer(value)})
    assert response.status_code == 200


def test_remote_with_a_valid_key_gets_401_while_remote_mode_is_off(remote_app, keys, monkeypatch):
    _, value = keys.create("laptop")
    monkeypatch.setattr(deps, "access_token", None)
    response = remote_app.post("/api/mcp", json=INITIALIZE, headers={**HEADERS, **_bearer(value)})
    assert response.status_code == 401
    assert "MCP key" in response.text and "Remote mode" in response.text


def test_remote_with_the_access_token_gets_401(remote_app, keys, monkeypatch):
    monkeypatch.setattr(deps, "access_token", TOKEN)
    response = remote_app.post("/api/mcp", json=INITIALIZE, headers={**HEADERS, **_bearer(TOKEN)})
    assert response.status_code == 401


def test_remote_with_no_credential_gets_401(remote_app, keys, monkeypatch):
    monkeypatch.setattr(deps, "access_token", TOKEN)
    assert remote_app.post("/api/mcp", json=INITIALIZE, headers=HEADERS).status_code == 401


def test_remote_with_a_revoked_key_gets_401(remote_app, keys, monkeypatch):
    info, value = keys.create("laptop")
    keys.revoke(info.id)
    monkeypatch.setattr(deps, "access_token", TOKEN)
    response = remote_app.post("/api/mcp", json=INITIALIZE, headers={**HEADERS, **_bearer(value)})
    assert response.status_code == 401


@pytest.mark.parametrize("method", ["get", "delete"])
def test_other_methods_from_a_remote_device_still_need_the_key(remote_app, keys, monkeypatch, method):
    monkeypatch.setattr(deps, "access_token", TOKEN)
    assert getattr(remote_app, method)("/api/mcp").status_code == 401


def test_a_request_with_an_origin_header_gets_403_from_anywhere(client, remote_app, keys, monkeypatch):
    _, value = keys.create("laptop")
    monkeypatch.setattr(deps, "access_token", TOKEN)
    origin = {"Origin": "https://evil.example"}
    assert client.post("/api/mcp", json=INITIALIZE, headers={**HEADERS, **origin}).status_code == 403
    assert client.get("/api/mcp", headers=origin).status_code == 403
    remote_headers = {**HEADERS, **_bearer(value), **origin}
    assert remote_app.post("/api/mcp", json=INITIALIZE, headers=remote_headers).status_code == 403


@pytest.mark.parametrize("content_type", ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data"])
def test_a_post_that_is_not_json_gets_403(client, content_type):
    headers = {**HEADERS, "Content-Type": content_type}
    assert client.post("/api/mcp", content="{}", headers=headers).status_code == 403


def test_a_post_with_no_content_type_gets_403(client):
    headers = {key: value for key, value in HEADERS.items() if key != "Content-Type"}
    assert client.post("/api/mcp", content=b"{}", headers=headers).status_code == 403


def test_json_with_a_charset_is_served(client):
    headers = {**HEADERS, "Content-Type": "application/json; charset=utf-8"}
    assert client.post("/api/mcp", content=json.dumps(INITIALIZE), headers=headers).status_code == 200


def test_the_json_guard_ignores_case(client):
    # The guard lets it through; the SDK itself is stricter about case and answers 415.
    headers = {**HEADERS, "Content-Type": "Application/JSON; charset=utf-8"}
    assert client.post("/api/mcp", content=json.dumps(INITIALIZE), headers=headers).status_code != 403


def test_the_mcp_path_needs_no_requested_with_header(client):
    headers = {key: value for key, value in HEADERS.items() if key != "X-Requested-With"}
    assert client.post("/api/mcp", json=INITIALIZE, headers=headers).status_code == 200


def test_mcp_keys_still_needs_requested_with(client):
    assert client.post("/api/mcp-keys", json={"name": "x"}).status_code == 403
    assert client.post("/api/mcp-keys", json={"name": "x"}, headers=HEADERS).status_code == 200


def test_a_valid_key_opens_nothing_outside_the_mcp_path(remote_app, keys, monkeypatch):
    _, value = keys.create("laptop")
    monkeypatch.setattr(deps, "access_token", TOKEN)
    assert remote_app.get("/api/transcripts", headers=_bearer(value)).status_code == 401
    ticket = remote_app.post(
        "/api/terminals/abc/ticket", headers={**_bearer(value), "X-Requested-With": "ledger"}
    )
    assert ticket.status_code == 401


def test_building_the_server_leaves_the_root_logger_alone():
    # The SDK's constructor calls logging.basicConfig, which only acts when the root logger has no handler,
    # so this test empties the root first. A handler left behind would print every log line twice.
    root = logging.getLogger()
    saved_handlers, saved_level = root.handlers[:], root.level
    root.handlers = []
    root.setLevel(logging.WARNING)
    try:
        mcp_server.build_server()
        assert root.handlers == []
        assert root.level == logging.WARNING
    finally:
        root.handlers = saved_handlers
        root.setLevel(saved_level)
