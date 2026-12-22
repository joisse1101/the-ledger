"""Access control: who may reach the API, and cross-origin access from the frontend."""

import asyncio
import json
from datetime import datetime

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.responses import PlainTextResponse
from starlette.routing import Route
from starlette.websockets import WebSocketDisconnect

from app.repositories.db import snapshot
from app import main as app_main
from app import deps
from app.domain.live_snapshot import LiveSnapshot
from app.domain.pending_decisions import PendingDecisions
from app.core.request_log import RequestLogMiddleware
from app.core.security import MCP_KEY_SCOPE_KEY, Refusal, SecurityMiddleware, new_token

TOKEN = "s3cret-token-value_0123456789"
HEADER = {"X-Requested-With": "ledger"}
BEARER = {"Authorization": f"Bearer {TOKEN}"}


@pytest.fixture(autouse=True)
def _isolated(isolated_db, monkeypatch):
    monkeypatch.setattr(deps, "live", LiveSnapshot(load_sessions=lambda: []))
    monkeypatch.setattr(deps, "decisions", PendingDecisions())


@pytest.fixture
def token(monkeypatch):
    monkeypatch.setattr(deps, "access_token", TOKEN)
    return TOKEN


def remote(**kwargs):
    """A phone on the LAN: a non-loopback client addressing the machine by its LAN IP."""
    kwargs.setdefault("base_url", "http://192.168.1.20:8501")
    return TestClient(app_main.app, client=("192.168.1.50", 5000), follow_redirects=False, **kwargs)


def local(host="localhost", client="127.0.0.1", headers=None, **kwargs):
    # `host` goes in the Host header itself, so values httpx would reject in a URL still get sent.
    return TestClient(
        app_main.app,
        base_url="http://localhost",
        client=(client, 50000),
        follow_redirects=False,
        headers={"Host": host, **(headers or {})},
        **kwargs,
    )


# ------------------------------------------------ who needs the token


@pytest.mark.parametrize("path", ["/api/meta", "/api/transcripts", "/api/live", "/api/nope"])
def test_a_remote_request_without_the_token_gets_401_and_no_data(token, path):
    response = remote().get(path)
    assert response.status_code == 401
    assert "printed" in response.text  # points at the address printed at startup
    assert "refreshed_at" not in response.text and "sessions" not in response.text


def test_a_wrong_token_is_refused_however_it_is_presented(token):
    assert remote().get("/api/meta", headers={"Authorization": "Bearer wrong"}).status_code == 401
    # A token that differs only in length or in non-ASCII must not crash the comparison.
    assert remote().get("/api/meta", headers={"Authorization": f"Bearer {TOKEN}x"}).status_code == 401
    non_ascii = {"Authorization": "Bearer é".encode("utf-8")}
    assert remote().get("/api/meta", headers=non_ascii).status_code == 401


@pytest.mark.parametrize(
    "header",
    [{"Forwarded": "for=203.0.113.9"}, {"X-Forwarded-For": "203.0.113.9"}, {"X-Real-IP": "203.0.113.9"}],
)
def test_a_request_forwarded_from_loopback_needs_the_token(token, header):
    proxied = local(headers=header)
    assert proxied.get("/api/meta").status_code == 401
    assert proxied.get("/api/meta", headers={"Authorization": f"Bearer {TOKEN}"}).status_code == 200


def test_the_bearer_header_is_accepted_case_insensitively(token):
    assert remote().get("/api/meta", headers={"Authorization": f"Bearer {TOKEN}"}).status_code == 200
    assert remote().get("/api/meta", headers={"Authorization": f"bearer {TOKEN}"}).status_code == 200


def test_a_token_in_the_query_string_is_no_longer_treated_specially(token):
    # The API ignores `?token=`: the frontend is what turns a printed link's token
    # into an Authorization header.
    response = remote().get("/api/meta", params={"token": TOKEN})
    assert response.status_code == 401
    assert "set-cookie" not in response.headers


@pytest.mark.parametrize("client", ["127.0.0.1", "::1", "::ffff:127.0.0.1"])
def test_plain_loopback_needs_no_token(token, client):
    assert local(client=client).get("/api/meta").status_code == 200


def test_loopback_needs_no_token_even_when_none_is_configured():
    assert local().get("/api/meta").status_code == 200


def test_with_no_token_configured_nothing_remote_gets_in():
    assert deps.access_token is None
    assert remote().get("/api/meta").status_code == 401
    assert remote().get("/api/meta", headers={"Authorization": "Bearer "}).status_code == 401


def test_no_response_ever_sets_a_cookie(token):
    for response in (
        remote().get("/api/meta", headers=BEARER),
        remote().get("/api/meta"),
        local().get("/api/meta"),
    ):
        assert "set-cookie" not in response.headers


def test_the_default_test_client_is_not_local():
    # Starlette's own TestClient identifies as host "testclient": not loopback, so refused.
    assert TestClient(app_main.app).get("/api/meta").status_code == 401


def test_a_request_with_no_client_address_is_not_local():
    async def app(scope, receive, send):
        raise AssertionError("must not be reached")

    sent = []

    async def send(message):
        sent.append(message)

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    scope = {
        "type": "http",
        "method": "GET",
        "path": "/api/meta",
        "query_string": b"",
        "headers": [(b"host", b"localhost")],
        "client": None,
    }
    asyncio.run(SecurityMiddleware(app, token=lambda: None)(scope, receive, send))
    assert sent[0]["status"] == 401


def test_a_remote_token_request_reaches_data_routes_without_a_device_header(token):
    for path in ("/api/meta", "/api/live", "/api/transcripts"):
        assert remote().get(path, headers=BEARER).status_code == 200


def test_websockets_are_refused(token):
    with pytest.raises(WebSocketDisconnect):
        with remote().websocket_connect("/ws", headers=BEARER):
            pass


def _seed_finished_session(isolated_db, write_config, write_transcript):
    folder = isolated_db / "projects" / "-h-alpha"
    transcript = folder / "aaa-1.jsonl"
    write_config(isolated_db / "claude.json", {"/h/alpha": {}})
    write_transcript(
        transcript,
        [{"type": "user", "timestamp": "2024-01-01T00:00:00Z", "cwd": "/h/alpha", "sessionId": "aaa-1",
          "message": {"content": "hi"}}],
    )
    snapshot.refresh()
    return transcript


def test_a_remote_delete_without_the_token_is_refused_and_deletes_nothing(
    token, isolated_db, write_config, write_transcript
):
    transcript = _seed_finished_session(isolated_db, write_config, write_transcript)

    # The custom header is present, so it is the missing token that stops this.
    response = remote().delete("/api/sessions/aaa-1", headers=HEADER)
    assert response.status_code == 401
    assert transcript.exists()
    assert remote().delete("/api/projects", params={"path": "/h/alpha"}, headers=HEADER).status_code == 401
    assert transcript.exists()

    # And without the header either: still 401, the token check comes first.
    assert remote().delete("/api/sessions/aaa-1").status_code == 401
    assert transcript.exists()


def test_a_remote_delete_with_a_valid_token_is_refused_too(
    token, isolated_db, write_config, write_transcript
):
    # A token widens what a remote device can read/trigger, but it no longer authorizes a delete.
    transcript = _seed_finished_session(isolated_db, write_config, write_transcript)
    authorized = remote(headers=BEARER)
    assert authorized.delete("/api/sessions/aaa-1", headers=HEADER).status_code == 403
    assert transcript.exists()
    assert authorized.delete("/api/projects", params={"path": "/h/alpha"}, headers=HEADER).status_code == 403
    assert transcript.exists()


def test_a_local_delete_needs_no_token(isolated_db, write_config, write_transcript):
    transcript = _seed_finished_session(isolated_db, write_config, write_transcript)
    assert local(headers=HEADER).delete("/api/sessions/aaa-1").status_code == 200
    assert not transcript.exists()


def test_meta_reports_is_local_false_for_a_remote_request(token):
    assert remote(headers=BEARER).get("/api/meta").json()["is_local"] is False


def test_a_changed_token_refuses_the_old_one(monkeypatch):
    monkeypatch.setattr(deps, "access_token", "new-token-value")
    assert remote().get("/api/meta", headers=BEARER).status_code == 401
    assert remote().get("/api/meta", headers={"Authorization": "Bearer new-token-value"}).status_code == 200


# ------------------------------------------------ token generation


def test_new_tokens_differ_and_are_at_least_128_bits():
    first, second = new_token(), new_token()
    assert first != second
    assert len(first) >= 43  # 32 random bytes, urlsafe-base64: at least 128 bits


def test_generating_a_token_writes_no_file(tmp_path, monkeypatch):
    workdir = tmp_path / "work"
    workdir.mkdir()
    monkeypatch.chdir(workdir)
    new_token()
    assert list(workdir.iterdir()) == []


# ------------------------------------------------ cross-site and rebinding guards


@pytest.mark.parametrize("method", ["post", "delete", "put", "patch"])
def test_a_state_changing_request_needs_the_custom_header(method):
    client = local()
    assert getattr(client, method)("/api/refresh").status_code == 403


def test_refresh_needs_the_header_and_works_with_it():
    assert local().post("/api/refresh").status_code == 403
    assert local().post("/api/refresh", headers=HEADER).status_code == 200
    assert local().post("/api/refresh", headers={"X-Requested-With": "other"}).status_code == 403


def test_a_get_needs_no_custom_header():
    assert local().get("/api/meta").status_code == 200


def test_the_custom_header_is_required_of_authorized_devices_too(token):
    phone = remote(headers=BEARER)
    assert phone.post("/api/refresh").status_code == 403
    assert phone.post("/api/refresh", headers=HEADER).status_code == 200


def test_a_cross_site_delete_without_the_header_deletes_nothing(isolated_db, write_config, write_transcript):
    transcript = _seed_finished_session(isolated_db, write_config, write_transcript)
    # What a form or fetch from another site can send: no custom header.
    assert local().delete("/api/sessions/aaa-1").status_code == 403
    assert transcript.exists()


@pytest.mark.parametrize(
    "host",
    ["evil.example", "localhost.evil.example", "127.0.0.1.evil.example", "localhost:abc", "0.0.0.0:8501"],
)
def test_loopback_with_another_host_name_is_refused(host):
    assert local(host=host).get("/api/meta").status_code == 403


@pytest.mark.parametrize("host", ["localhost", "localhost:9000", "LOCALHOST:8501", "127.0.0.1:8501", "[::1]:8501"])
def test_loopback_host_names_are_accepted_with_or_without_a_port(host):
    assert local(host=host).get("/api/meta").status_code == 200


# ------------------------------------------------ no CORS


@pytest.mark.parametrize("path", ["/api/meta", "/api/nope", "/api/refresh"])
def test_no_response_ever_carries_a_cors_header(token, path):
    # There is no CORSMiddleware: every legitimate caller (dev server, `vite preview`,
    # the gateway) reaches the API through a same-origin proxy, so no origin - not even
    # the frontend's own - is ever granted permission to read a response cross-origin.
    origin = {"Origin": "https://evil.example"}
    frontend_origin = {"Origin": "http://localhost:4173"}
    responses = [
        local().get(path, headers=origin),
        local().post(path, headers={**origin, **HEADER}),
        remote().get(path, headers=origin),  # 401
        remote(headers=BEARER).get(path, headers=origin),
        remote(headers=BEARER).get(path, headers=frontend_origin),
        local(host="evil.example").get(path, headers=origin),  # 403
    ]
    for response in responses:
        assert not [h for h in response.headers if h.lower().startswith("access-control-")], response


def test_a_preflight_request_gets_no_cors_treatment():
    response = local().options(
        "/api/sessions/aaa-1",
        headers={
            "Origin": "http://localhost:4173",
            "Access-Control-Request-Method": "DELETE",
            "Access-Control-Request-Headers": "authorization,x-requested-with",
        },
    )
    assert "access-control-allow-origin" not in response.headers


def test_only_a_get_of_the_download_link_shape_skips_the_token(token):
    link = "/api/files/download/" + "a" * 32

    # The shape match lets a GET through to the route (which then refuses the invented ticket)...
    assert remote().get(link).status_code != 401
    # ...but no other method, and no near-miss path, gets past the token check.
    assert remote().delete(link, headers=HEADER).status_code == 401
    assert remote().post(link, headers=HEADER).status_code == 401
    assert remote().get("/api/files/download/short").status_code == 401
    assert remote().get("/api/files/download/" + "a" * 32 + "/x").status_code == 401


# ------------------------------------------------ the built page needs no token


def _page_app(tmp_path):
    dist = tmp_path / "dist"
    dist.mkdir(exist_ok=True)
    (dist / "index.html").write_text("<html>the page</html>", encoding="utf-8")
    return app_main.create_app(stable=True, dist_dir=dist)


def _remote_page(tmp_path):
    return TestClient(
        _page_app(tmp_path),
        base_url="http://192.168.1.20:8501",
        client=("192.168.1.50", 5000),
        follow_redirects=False,
    )


def test_a_remote_page_get_needs_no_token(tmp_path):
    client = _remote_page(tmp_path)
    assert deps.access_token is None
    assert client.get("/").status_code == 200
    assert client.get("/sessions/abc").status_code == 200
    assert client.head("/").status_code == 200


def test_a_remote_api_request_still_needs_the_token_in_a_stable_copy(tmp_path, token):
    client = _remote_page(tmp_path)
    assert client.get("/api/meta").status_code == 401
    assert client.get("/api/nope").status_code == 401
    assert client.get("/api").status_code == 401
    assert client.get("/api/meta", headers=BEARER).status_code == 200


def test_a_remote_post_to_a_page_path_is_refused(tmp_path, token):
    client = _remote_page(tmp_path)
    assert client.post("/").status_code == 401
    assert client.post("/", headers=BEARER).status_code == 403  # no CSRF header
    assert client.post("/", headers={**BEARER, **HEADER}).status_code == 405  # nothing there takes it


def test_a_local_page_get_still_needs_a_loopback_host(tmp_path):
    client = TestClient(
        _page_app(tmp_path),
        base_url="http://localhost",
        client=("127.0.0.1", 50000),
        headers={"Host": "evil.example"},
    )
    assert client.get("/").status_code == 403


# ------------------------------------------------ the access line names why a request was refused

MOCK_PRESENTED = "mock-token-value"  # what the caller sends; it must never reach a log line
REASONS = [
    "no_token", "bad_host", "missing_csrf_header", "mcp_origin", "mcp_not_json", "mcp_key_invalid",
    "websocket_refused",
]


class _McpStandIn:
    async def __call__(self, scope, receive, send):
        await PlainTextResponse("mcp")(scope, receive, send)


def _logged_app(token="mock-other-token"):
    """Security inside the request-log middleware, as the real app is ordered, over two stand-in routes."""
    app = FastAPI()

    @app.get("/api/ping")
    def ping() -> dict:
        return {"ok": True}

    @app.post("/api/refresh")
    def refresh() -> dict:
        return {"ok": True}

    app.router.routes.append(Route("/api/mcp", endpoint=_McpStandIn()))
    app.add_middleware(SecurityMiddleware, token=lambda: token, resolve_key=lambda presented: None)
    app.add_middleware(RequestLogMiddleware)
    return app


def _remote_client(app, **kwargs):
    return TestClient(app, base_url="http://192.168.1.20:8501", client=("192.168.1.50", 5000), **kwargs)


def _local_client(app, host="localhost", **kwargs):
    return TestClient(
        app, base_url="http://localhost", client=("127.0.0.1", 50000), headers={"Host": host, **kwargs.pop("headers", {})},
        **kwargs,
    )


def _the_line(logged, event="http.request"):
    found = [line for line in logged if line["attributes"].get("event") == event]
    assert len(found) == 1
    assert MOCK_PRESENTED not in json.dumps(logged)
    return found[0]


def test_a_wrong_token_is_logged_as_no_token_without_the_token(logged):
    response = _remote_client(_logged_app()).get("/api/ping", headers={"Authorization": f"Bearer {MOCK_PRESENTED}"})

    line = _the_line(logged)
    assert response.status_code == 401
    assert (line["severity_text"], line["attributes"]["status"], line["attributes"]["reason"]) == ("WARNING", 401, "no_token")


def test_a_non_loopback_host_is_logged_as_bad_host(logged):
    response = _local_client(_logged_app(), host="evil.example").get(
        "/api/ping", headers={"Authorization": f"Bearer {MOCK_PRESENTED}"}
    )

    line = _the_line(logged)
    assert (response.status_code, line["attributes"]["status"], line["attributes"]["reason"]) == (403, 403, "bad_host")


def test_a_missing_csrf_header_is_logged_as_missing_csrf_header(logged):
    response = _local_client(_logged_app()).post("/api/refresh", headers={"Authorization": f"Bearer {MOCK_PRESENTED}"})

    line = _the_line(logged)
    assert (response.status_code, line["attributes"]["reason"]) == (403, "missing_csrf_header")


def test_a_browser_calling_the_mcp_address_is_logged_as_mcp_origin(logged):
    response = _local_client(_logged_app()).get(
        "/api/mcp", headers={"Origin": "https://evil.example", "Authorization": f"Bearer {MOCK_PRESENTED}"}
    )

    line = _the_line(logged)
    assert (response.status_code, line["attributes"]["reason"]) == (403, "mcp_origin")


def test_a_non_json_post_to_the_mcp_address_is_logged_as_mcp_not_json(logged):
    response = _local_client(_logged_app()).post(
        "/api/mcp", content=b"x", headers={"Content-Type": "text/plain", "Authorization": f"Bearer {MOCK_PRESENTED}"}
    )

    line = _the_line(logged)
    assert (response.status_code, line["attributes"]["reason"]) == (403, "mcp_not_json")


def test_an_unknown_mcp_key_is_logged_as_mcp_key_invalid_without_the_key(logged):
    response = _remote_client(_logged_app()).post(
        "/api/mcp", json={}, headers={"Authorization": f"Bearer {MOCK_PRESENTED}"}
    )

    line = _the_line(logged)
    assert (response.status_code, line["attributes"]["reason"]) == (401, "mcp_key_invalid")


def test_a_refused_websocket_is_logged_as_websocket_refused_without_its_ticket(logged):
    client = _remote_client(_logged_app())

    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"/somewhere/else?ticket={MOCK_PRESENTED}"):
            pass

    line = _the_line(logged, event="websocket.end")
    assert (line["attributes"]["close_code"], line["attributes"]["reason"]) == (1008, "websocket_refused")


def test_every_listed_reason_has_a_test_and_a_refusal_code():
    assert sorted(REASONS) == sorted(reason.value for reason in Refusal)


def test_a_request_that_is_served_carries_no_reason(logged):
    _local_client(_logged_app()).post("/api/refresh", headers=HEADER)

    line = _the_line(logged)
    assert (line["attributes"]["status"], "reason" in line["attributes"]) == (200, False)


# ------------------------------------------------ an accepted MCP key leaves its id in the scope

MOCK_KEY_VALUE = "mock-valid-key-value"
MOCK_KEY_ID = "mockkeyid0001"


class _ScopeRecorder:
    """A stand-in for the MCP endpoint that keeps the scope key it was reached with."""

    def __init__(self):
        self.seen = []

    async def __call__(self, scope, receive, send):
        self.seen.append(scope.get(MCP_KEY_SCOPE_KEY))
        await PlainTextResponse("mcp")(scope, receive, send)


def _key_app(recorder, remote_mode_on=True):
    app = FastAPI()
    app.router.routes.append(Route("/api/mcp", endpoint=recorder))
    resolve = lambda presented: MOCK_KEY_ID if presented == MOCK_KEY_VALUE else None  # noqa: E731
    app.add_middleware(
        SecurityMiddleware, token=lambda: "mock-other-token" if remote_mode_on else None, resolve_key=resolve
    )
    return app


def _post_mcp(client, key_value):
    return client.post("/api/mcp", json={}, headers={"Authorization": f"Bearer {key_value}"})


def test_an_accepted_mcp_key_leaves_its_id_in_the_scope():
    recorder = _ScopeRecorder()

    response = _post_mcp(_remote_client(_key_app(recorder)), MOCK_KEY_VALUE)

    assert (response.status_code, recorder.seen) == (200, [MOCK_KEY_ID])


def test_a_refused_mcp_key_leaves_no_id_in_the_scope():
    recorder = _ScopeRecorder()

    response = _post_mcp(_remote_client(_key_app(recorder)), "mock-wrong-key-value")

    assert (response.status_code, recorder.seen) == (401, [])


def test_a_valid_key_while_remote_mode_is_off_leaves_no_id_in_the_scope():
    recorder = _ScopeRecorder()

    response = _post_mcp(_remote_client(_key_app(recorder, remote_mode_on=False)), MOCK_KEY_VALUE)

    assert (response.status_code, recorder.seen) == (401, [])


def test_a_local_caller_leaves_no_id_in_the_scope_even_when_it_sends_a_valid_key():
    recorder = _ScopeRecorder()

    response = _post_mcp(_local_client(_key_app(recorder)), MOCK_KEY_VALUE)

    assert (response.status_code, recorder.seen) == (200, [None])
