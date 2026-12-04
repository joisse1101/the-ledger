import pytest
from fastapi.testclient import TestClient

from app import main as app_main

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
