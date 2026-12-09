"""Tests for `app.core.request_log`, the request-ID and access-line middleware.

The first block is the spike that settled the two risks in the change's design: what the matched route
looks like in the ASGI scope, and what uvicorn logs for an unhandled exception. The observed values are
written above each assertion.
"""

from __future__ import annotations

import asyncio
import hashlib
import inspect
import json
import logging
import re
from pathlib import Path
from typing import Any, Optional

import pytest
from fastapi import FastAPI, HTTPException, Request, Response, WebSocket
from starlette.responses import PlainTextResponse
from starlette.routing import Route
from starlette.testclient import TestClient
from starlette.types import ASGIApp, Message, Receive, Scope, Send
from starlette.websockets import WebSocketDisconnect
from uvicorn.protocols.http import h11_impl

from app.core import log_context
from app.core.log_format import JsonFormatter
from app.core.request_log import RequestLogMiddleware, access_level, route_label
from app.core.security import SecurityMiddleware
from app.main import create_app

# A ticket-shaped value that matches the download link pattern. It is a mock, not a real credential.
MOCK_TICKET = "mock-ticket-value-0123456789"


class ScopeRecorder:
    """Outermost ASGI wrapper: after the app has handled a request, keeps what it left in the scope."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app
        self.scopes: list[Scope] = []

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        await self.app(scope, receive, send)
        if scope["type"] == "http":
            self.scopes.append(scope)


@pytest.fixture
def dist_dir(tmp_path: Path) -> Path:
    folder = tmp_path / "dist"
    folder.mkdir()
    (folder / "index.html").write_text("<html></html>", encoding="utf-8")
    (folder / "app.js").write_text("// mock", encoding="utf-8")
    return folder


def _observe(dist_dir: Path, path: str, *, with_page: bool) -> tuple[int, Scope]:
    """Send one local GET through the real app and return its status and the scope it ended with."""
    recorder = ScopeRecorder(create_app(stable=with_page, dist_dir=dist_dir))
    client = TestClient(
        recorder,
        base_url="http://localhost",
        client=("127.0.0.1", 50000),
        raise_server_exceptions=False,
        headers={"x-requested-with": "ledger"},
    )
    response = client.get(path)
    return response.status_code, recorder.scopes[-1]


def test_spike_fastapi_route_puts_its_template_in_scope_route(dist_dir):
    status, scope = _observe(dist_dir, f"/api/files/download/{MOCK_TICKET}", with_page=False)

    # Observed: scope["route"] is an APIRoute, `.path` is "/api/files/download/{ticket}" (the template, not
    # the ticket), and scope["endpoint"] is the route function. The request itself ended 403 (bad ticket).
    assert status == 403
    assert type(scope["route"]).__name__ == "APIRoute"
    assert scope["route"].path == "/api/files/download/{ticket}"
    assert MOCK_TICKET not in scope["route"].path


def test_spike_mcp_route_has_no_route_but_names_its_endpoint(dist_dir):
    status, scope = _observe(dist_dir, "/api/mcp", with_page=False)

    # Observed: no "route" key at all (it is a plain Starlette Route, which does not set one). scope["endpoint"]
    # is the McpEndpoint object, and the path is exactly "/api/mcp". The status is 503 because its session
    # manager is not running (no lifespan here), which is irrelevant to the label.
    assert status == 503
    assert "route" not in scope
    assert type(scope["endpoint"]).__name__ == "McpEndpoint"
    assert scope["path"] == "/api/mcp"


@pytest.mark.parametrize("path", ["/", "/app.js", "/deep/link"])
def test_spike_built_page_has_no_route_but_names_its_endpoint(dist_dir, path):
    status, scope = _observe(dist_dir, path, with_page=True)

    # Observed: no "route" key. scope["endpoint"] is the BuiltPage mount for the page, a file and a deep link
    # (status 200 for all three), and the path is outside /api.
    assert status == 200
    assert "route" not in scope
    assert type(scope["endpoint"]).__name__ == "BuiltPage"
    assert not scope["path"].startswith("/api")


def test_spike_unknown_path_leaves_neither_route_nor_endpoint(dist_dir):
    status, scope = _observe(dist_dir, "/api/nope", with_page=False)

    # Observed with no built page mounted: 404, and the scope holds neither "route" nor "endpoint".
    assert status == 404
    assert "route" not in scope
    assert "endpoint" not in scope


def test_spike_unknown_path_under_api_still_reaches_the_built_page_mount(dist_dir):
    status, scope = _observe(dist_dir, "/api/nope", with_page=True)

    # Observed with the built page mounted: 404 from BuiltPage, no "route", scope["endpoint"] is the
    # BuiltPage mount. So "endpoint is set" alone does not mean the page: the path must be outside /api too.
    assert status == 404
    assert "route" not in scope
    assert type(scope["endpoint"]).__name__ == "BuiltPage"
    assert scope["path"].startswith("/api/")


def test_spike_unknown_path_outside_api_without_page_is_unmatched(dist_dir):
    status, scope = _observe(dist_dir, "/deep/link", with_page=False)

    # Observed: a dev copy mounts no page, so a path outside /api gives 404 with no "route" and no "endpoint".
    assert status == 404
    assert "route" not in scope
    assert "endpoint" not in scope


def test_spike_uvicorn_logs_unhandled_exceptions_on_uvicorn_error():
    run_asgi = inspect.getsource(h11_impl.RequestResponseCycle.run_asgi)
    module = inspect.getsource(h11_impl)

    # Observed in the installed uvicorn 0.56.0 (h11 and httptools protocols alike): `run_asgi` catches the
    # exception and calls `self.logger.error("Exception in ASGI application\n", exc_info=exc)`, where
    # `self.logger` is `logging.getLogger("uvicorn.error")`. The message starts with the design's prefix and
    # ends with a newline; the WebSocket protocols log the same text with `logger.exception`.
    assert 'msg = "Exception in ASGI application\\n"' in run_asgi
    assert "self.logger.error(msg, exc_info=exc)" in run_asgi
    assert 'self.logger = logging.getLogger("uvicorn.error")' in module


# ---------------------------------------------------------------------------------------------------------
# The middleware itself, over a throwaway app. Every credential below is a mock value.
# ---------------------------------------------------------------------------------------------------------

HEX32 = re.compile(r"[0-9a-f]{32}")
CALLER_ID = "0123456789abcdef" * 2
MOCK_SECRET = "mock-ticket-value"
route_log = logging.getLogger("ledger.test_request_log")


class _McpStandIn:
    """An ASGI endpoint in a plain Starlette `Route`, as the real MCP endpoint is."""

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        await PlainTextResponse("mcp")(scope, receive, send)


class _PageStandIn:
    """Mounted at "/", like the built page: answers everything, and 404 under /api."""

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        status = 404 if scope["path"].startswith("/api/") else 200
        await PlainTextResponse("page", status_code=status)(scope, receive, send)


def build_app(*, secured: bool = False, page: bool = True) -> FastAPI:
    app = FastAPI()

    @app.get("/api/ping")
    def ping() -> dict:
        return {"ok": True}

    @app.get("/api/seen-id")
    def seen_id() -> dict:
        route_log.warning("inside the request")
        return {"request_id": log_context.get_request_id()}

    @app.put("/api/files")
    def put_file() -> dict:
        return {"stored": True}

    @app.delete("/api/files/{name}")
    def delete_file(name: str) -> dict:
        return {"deleted": name}

    @app.get("/api/files/download/{ticket}")
    def download(ticket: str) -> dict:
        return {"ok": True}

    @app.get("/api/missing")
    def missing() -> None:
        raise HTTPException(status_code=404)

    @app.get("/api/broken")
    def broken() -> Response:
        return Response(status_code=500)

    @app.get("/api/raise")
    def explode() -> None:
        raise RuntimeError("mock failure")

    @app.post("/api/upload")
    async def upload(request: Request) -> dict:
        digest, size = hashlib.sha256(), 0
        async for chunk in request.stream():
            digest.update(chunk)
            size += len(chunk)
        return {"size": size, "sha256": digest.hexdigest()}

    @app.websocket("/api/terminals/{name}/ws")
    async def terminal(websocket: WebSocket, name: str) -> None:
        await websocket.accept()
        await websocket.send_text("hello")
        await websocket.close(code=4000)

    @app.websocket("/api/terminals/{name}/echo")
    async def echo(websocket: WebSocket, name: str) -> None:
        await websocket.accept()
        try:
            while True:
                await websocket.receive_text()
        except WebSocketDisconnect:
            pass

    app.router.routes.append(Route("/api/mcp", endpoint=_McpStandIn()))
    if page:
        app.mount("/", _PageStandIn())
    if secured:
        app.add_middleware(SecurityMiddleware, token=lambda: None)
    app.add_middleware(RequestLogMiddleware)
    return app


def local_client(app: ASGIApp, **options: Any) -> TestClient:
    return TestClient(
        app,
        base_url="http://localhost",
        client=("127.0.0.1", 50000),
        raise_server_exceptions=False,
        headers={"x-requested-with": "ledger"},
        **options,
    )


@pytest.fixture
def lines():
    """Every log line written during a test, as the parsed JSON the file would hold (so `trace_id` is visible)."""
    written: list[dict] = []

    class _Collect(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            # Only the app's own lines: the test client's library logs a line per request too.
            if record.name.startswith("ledger"):
                written.append(json.loads(self.format(record)))

    handler = _Collect()
    handler.setFormatter(JsonFormatter("backend"))
    root = logging.getLogger()
    previous_level = root.level
    root.addHandler(handler)
    root.setLevel(logging.DEBUG)
    yield written
    root.removeHandler(handler)
    root.setLevel(previous_level)


def events(lines: list[dict], event: str) -> list[dict]:
    return [line for line in lines if line["attributes"].get("event") == event]


def access_lines(lines: list[dict]) -> list[dict]:
    return events(lines, "http.request")


def one_access_line(lines: list[dict]) -> dict:
    found = access_lines(lines)
    assert len(found) == 1
    return found[0]


def asgi_scope(kind: str = "http", **fields: Any) -> Scope:
    scope: Scope = {"type": kind, "path": "/x", "headers": [], "client": ("127.0.0.1", 50000), "query_string": b""}
    if kind == "http":
        scope["method"] = "GET"
    scope.update(fields)
    return scope


async def drive(app: ASGIApp, scope: Scope, incoming: Optional[list[Message]] = None) -> list[Message]:
    """Call `app` directly and return the messages it sent."""
    queue = list(incoming or [{"type": "http.request", "body": b"", "more_body": False}])
    sent: list[Message] = []

    async def receive() -> Message:
        return queue.pop(0)

    async def send(message: Message) -> None:
        sent.append(message)

    await app(scope, receive, send)
    return sent


def header_of(message: Message, name: bytes) -> list[bytes]:
    return [value for key, value in message["headers"] if key == name]


# --- request ID -----------------------------------------------------------------------------------------


def test_a_request_without_an_id_gets_a_new_32_hex_id_that_is_on_its_lines_and_its_response(lines):
    response = local_client(build_app()).get("/api/seen-id")

    request_id = response.headers["x-request-id"]
    assert HEX32.fullmatch(request_id)
    assert response.json() == {"request_id": request_id}
    assert [line["trace_id"] for line in lines] == [request_id, request_id]  # the route's line, then the access line


def test_each_request_gets_its_own_id():
    client = local_client(build_app())

    first = client.get("/api/ping").headers["x-request-id"]
    second = client.get("/api/ping").headers["x-request-id"]

    assert first != second


def test_a_caller_id_of_32_lowercase_hex_is_kept_and_returned(lines):
    response = local_client(build_app()).get("/api/seen-id", headers={"X-Request-ID": CALLER_ID})

    assert response.headers["x-request-id"] == CALLER_ID
    assert {line["trace_id"] for line in lines} == {CALLER_ID}


@pytest.mark.parametrize(
    "supplied",
    ["short", "A" * 32, "0123456789abcdef" * 2 + "0", "g" * 32, "0123456789abcdef0123456789abcde ", "<script>" + "a" * 24],
)
def test_an_unusable_caller_id_is_replaced_and_never_logged(supplied, lines):
    response = local_client(build_app()).get("/api/seen-id", headers={"X-Request-ID": supplied})

    request_id = response.headers["x-request-id"]
    assert request_id != supplied
    assert HEX32.fullmatch(request_id)
    assert supplied not in json.dumps(lines)
    assert {line["trace_id"] for line in lines} == {request_id}


def test_a_request_the_security_checks_refuse_still_gets_an_id_and_is_logged_under_it(lines):
    response = TestClient(build_app(secured=True)).get("/api/ping")  # the default test client is not local

    assert response.status_code == 401
    request_id = response.headers["x-request-id"]
    assert HEX32.fullmatch(request_id)
    line = one_access_line(lines)
    assert line["trace_id"] == request_id
    assert (line["severity_text"], line["attributes"]["status"], line["attributes"]["local"]) == ("WARNING", 401, False)


def test_a_refused_request_keeps_a_valid_caller_id():
    response = TestClient(build_app(secured=True)).get("/api/ping", headers={"X-Request-ID": CALLER_ID})

    assert response.status_code == 401
    assert response.headers["x-request-id"] == CALLER_ID


def test_the_id_is_cleared_when_the_request_ends():
    async def check() -> list[Optional[str]]:
        seen: list[Optional[str]] = []

        async def inner(scope: Scope, receive: Receive, send: Send) -> None:
            seen.append(log_context.get_request_id())
            await PlainTextResponse("ok")(scope, receive, send)

        seen.append(log_context.get_request_id())
        await drive(RequestLogMiddleware(inner), asgi_scope())
        seen.append(log_context.get_request_id())
        return seen

    before, during, after = asyncio.run(check())

    assert before is None and after is None
    assert HEX32.fullmatch(during)


def test_a_response_start_with_no_headers_still_gets_the_id():
    async def inner(scope: Scope, receive: Receive, send: Send) -> None:
        await send({"type": "http.response.start", "status": 204})
        await send({"type": "http.response.body", "body": b""})

    sent = asyncio.run(drive(RequestLogMiddleware(inner), asgi_scope()))

    assert len(header_of(sent[0], b"x-request-id")) == 1
    assert sent[1] == {"type": "http.response.body", "body": b""}


def test_a_websocket_refused_with_an_http_response_carries_the_id():
    async def inner(scope: Scope, receive: Receive, send: Send) -> None:
        await send({"type": "websocket.http.response.start", "status": 403, "headers": [(b"x-other", b"1")]})
        await send({"type": "websocket.http.response.body", "body": b""})

    sent = asyncio.run(drive(RequestLogMiddleware(inner), asgi_scope("websocket"), [{"type": "websocket.connect"}]))

    assert header_of(sent[0], b"x-other") == [b"1"]
    assert HEX32.fullmatch(header_of(sent[0], b"x-request-id")[0].decode())


def test_a_non_http_scope_passes_through_untouched():
    async def inner(scope: Scope, receive: Receive, send: Send) -> None:
        await send({"type": "lifespan.startup.complete"})

    sent = asyncio.run(drive(RequestLogMiddleware(inner), {"type": "lifespan"}, [{"type": "lifespan.startup"}]))

    assert sent == [{"type": "lifespan.startup.complete"}]


# --- a streamed body arrives whole ----------------------------------------------------------------------


def test_a_streamed_upload_through_the_middleware_arrives_whole():
    chunks = [bytes([n]) * 100_000 for n in range(1, 6)]

    def stream():
        yield from chunks

    response = local_client(build_app()).post("/api/upload", content=stream())

    assert response.status_code == 200
    assert response.json() == {"size": 500_000, "sha256": hashlib.sha256(b"".join(chunks)).hexdigest()}


def test_request_chunks_reach_the_app_in_order_and_unbuffered():
    async def inner(scope: Scope, receive: Receive, send: Send) -> None:
        received = []
        while True:
            message = await receive()
            received.append(message["body"])
            if not message["more_body"]:
                break
        await PlainTextResponse(b"|".join(received).decode())(scope, receive, send)

    incoming = [
        {"type": "http.request", "body": b"one", "more_body": True},
        {"type": "http.request", "body": b"two", "more_body": True},
        {"type": "http.request", "body": b"three", "more_body": False},
    ]
    sent = asyncio.run(drive(RequestLogMiddleware(inner), asgi_scope(method="POST"), incoming))

    assert sent[1]["body"] == b"one|two|three"


# --- the access line ------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("method", "path", "status", "severity"),
    [
        ("GET", "/api/ping", 200, "DEBUG"),
        ("PUT", "/api/files", 200, "INFO"),
        ("DELETE", "/api/files/mock-name", 200, "INFO"),
        ("GET", "/api/missing", 404, "WARNING"),
        ("GET", "/api/broken", 500, "ERROR"),
    ],
)
def test_the_access_line_level_follows_the_outcome(method, path, status, severity, lines):
    response = local_client(build_app()).request(method, path)

    line = one_access_line(lines)
    assert response.status_code == status
    assert line["attributes"]["status"] == status
    assert line["severity_text"] == severity


@pytest.mark.parametrize(
    ("method", "status", "level"),
    [
        ("GET", 200, logging.DEBUG),
        ("HEAD", 200, logging.DEBUG),
        ("GET", 307, logging.DEBUG),
        ("POST", 200, logging.INFO),
        ("PATCH", 204, logging.INFO),
        ("GET", 404, logging.WARNING),
        ("POST", 422, logging.WARNING),
        ("GET", 500, logging.ERROR),
        ("DELETE", 503, logging.ERROR),
    ],
)
def test_access_level_rules(method, status, level):
    assert access_level(method, status) == level


def test_a_successful_poll_is_hidden_at_the_default_level(lines):
    logging.getLogger().setLevel(logging.INFO)

    local_client(build_app()).get("/api/ping")

    assert access_lines(lines) == []


def test_a_successful_change_logs_the_route_template_status_and_duration(lines):
    local_client(build_app()).put("/api/files", content=b"mock body")

    attributes = one_access_line(lines)["attributes"]
    assert attributes["method"] == "PUT"
    assert attributes["route"] == "/api/files"
    assert attributes["status"] == 200
    assert attributes["local"] is True
    assert isinstance(attributes["duration_ms"], float) and attributes["duration_ms"] >= 0


def test_the_access_line_says_whether_the_caller_was_local(lines):
    TestClient(build_app()).get("/api/ping")  # the default test client is not local

    assert one_access_line(lines)["attributes"]["local"] is False


def test_a_download_ticket_in_the_path_is_logged_as_the_template_only(lines):
    local_client(build_app()).get(f"/api/files/download/{MOCK_SECRET}")

    assert one_access_line(lines)["attributes"]["route"] == "/api/files/download/{ticket}"
    assert MOCK_SECRET not in json.dumps(lines)


def test_query_strings_and_credential_headers_are_never_logged(lines):
    local_client(build_app()).get(
        f"/api/ping?token={MOCK_SECRET}&ticket={MOCK_SECRET}",
        headers={"Authorization": f"Bearer {MOCK_SECRET}", "Cookie": f"session={MOCK_SECRET}"},
    )

    dumped = json.dumps(lines)
    assert MOCK_SECRET not in dumped
    assert "token=" not in dumped


def test_an_unknown_path_is_logged_as_unmatched_and_not_by_its_path(lines):
    response = local_client(build_app(page=False)).get(f"/api/{MOCK_SECRET}/nope")

    assert response.status_code == 404
    attributes = one_access_line(lines)["attributes"]
    assert attributes["route"] == "unmatched"
    assert MOCK_SECRET not in json.dumps(lines)


def test_an_unknown_api_path_that_reaches_the_page_mount_is_still_unmatched(lines):
    local_client(build_app(page=True)).get("/api/nope")

    assert one_access_line(lines)["attributes"]["route"] == "unmatched"


def test_the_mcp_endpoint_is_labelled_by_its_address(lines):
    local_client(build_app()).get("/api/mcp")

    assert one_access_line(lines)["attributes"]["route"] == "/api/mcp"


def test_a_path_served_by_the_page_is_labelled_page(lines):
    local_client(build_app()).get("/deep/link")

    assert one_access_line(lines)["attributes"]["route"] == "<page>"


def test_route_label_prefers_the_matched_template():
    class _Route:
        path = "/api/files/{name}"

    assert route_label({"route": _Route(), "path": "/api/files/x", "endpoint": object()}) == "/api/files/{name}"


@pytest.mark.parametrize(
    ("scope", "label"),
    [
        ({"path": "/api/mcp", "endpoint": object()}, "/api/mcp"),
        ({"path": "/", "endpoint": object()}, "<page>"),
        ({"path": "/assets/app.js", "endpoint": object()}, "<page>"),
        ({"path": "/api/nope", "endpoint": object()}, "unmatched"),
        ({"path": "/api", "endpoint": object()}, "unmatched"),
        ({"path": "/apix", "endpoint": object()}, "<page>"),
        ({"path": "/anything"}, "unmatched"),
        ({"path": "/api/mcp"}, "unmatched"),
        ({}, "unmatched"),
    ],
)
def test_route_label_fallbacks(scope, label):
    assert route_label(scope) == label


def test_a_route_with_an_empty_path_falls_back_to_the_endpoint_labels():
    class _MountAtRoot:
        path = ""

    assert route_label({"route": _MountAtRoot(), "path": "/deep/link", "endpoint": object()}) == "<page>"


def test_exactly_one_access_line_is_written_per_request(lines):
    local_client(build_app()).put("/api/files")

    assert len(access_lines(lines)) == 1


# --- WebSocket ------------------------------------------------------------------------------------------


def test_a_websocket_that_the_server_closes_logs_one_line_with_route_close_code_and_duration(lines):
    client = local_client(build_app())

    with client.websocket_connect(f"/api/terminals/abc/ws?ticket={MOCK_SECRET}") as socket:
        assert socket.receive_text() == "hello"
        with pytest.raises(WebSocketDisconnect):
            socket.receive_text()

    ended = events(lines, "websocket.end")
    assert len(ended) == 1
    assert access_lines(lines) == []
    attributes = ended[0]["attributes"]
    assert attributes["route"] == "/api/terminals/{name}/ws"
    assert attributes["close_code"] == 4000
    assert attributes["local"] is True
    assert isinstance(attributes["duration_ms"], float) and attributes["duration_ms"] >= 0
    assert HEX32.fullmatch(ended[0]["trace_id"])


def test_a_websocket_query_string_never_appears_in_any_line(lines):
    client = local_client(build_app())

    with client.websocket_connect(f"/api/terminals/abc/ws?ticket={MOCK_SECRET}&token={MOCK_SECRET}") as socket:
        socket.receive_text()

    dumped = json.dumps(lines)
    assert MOCK_SECRET not in dumped
    assert "ticket=" not in dumped
    assert "/api/terminals/abc/ws" not in dumped


def test_a_websocket_the_client_closes_logs_the_clients_close_code(lines):
    client = local_client(build_app())

    with client.websocket_connect("/api/terminals/abc/echo") as socket:
        socket.send_text("bye")

    assert events(lines, "websocket.end")[0]["attributes"]["close_code"] == 1000


def test_a_websocket_the_security_checks_refuse_logs_the_refusal_code(lines):
    client = TestClient(build_app(secured=True))

    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/somewhere/else"):
            pass

    attributes = events(lines, "websocket.end")[0]["attributes"]
    assert attributes["close_code"] == 1008
    assert attributes["route"] == "unmatched"
    assert attributes["local"] is False


def test_a_client_hanging_up_inside_the_route_is_not_logged_as_a_failure(lines):
    async def inner(scope: Scope, receive: Receive, send: Send) -> None:
        raise WebSocketDisconnect(1001)

    with pytest.raises(WebSocketDisconnect):
        asyncio.run(drive(RequestLogMiddleware(inner), asgi_scope("websocket"), [{"type": "websocket.connect"}]))

    ended = events(lines, "websocket.end")[0]
    assert (ended["severity_text"], ended["attributes"]["close_code"]) == ("INFO", 1001)
    assert events(lines, "request.exception") == []


def test_a_websocket_that_raises_is_logged_as_an_internal_error_and_re_raised(lines):
    async def inner(scope: Scope, receive: Receive, send: Send) -> None:
        raise RuntimeError("mock failure")

    with pytest.raises(RuntimeError):
        asyncio.run(drive(RequestLogMiddleware(inner), asgi_scope("websocket"), [{"type": "websocket.connect"}]))

    ended = events(lines, "websocket.end")[0]
    assert (ended["severity_text"], ended["attributes"]["close_code"]) == ("ERROR", 1011)
    assert len([line for line in lines if "exception.stacktrace" in line["attributes"]]) == 1


# --- unhandled exceptions -------------------------------------------------------------------------------


def test_an_unhandled_exception_still_gives_the_caller_a_500(lines):
    response = local_client(build_app()).get("/api/raise")

    assert response.status_code == 500


def test_an_unhandled_exception_is_re_raised_to_the_server():
    client = TestClient(
        build_app(), base_url="http://localhost", client=("127.0.0.1", 50000), raise_server_exceptions=True
    )

    with pytest.raises(RuntimeError, match="mock failure"):
        client.get("/api/raise")


def test_an_unhandled_exception_is_logged_once_with_its_traceback_and_the_request_id(lines):
    local_client(build_app()).get("/api/raise")

    with_traceback = [line for line in lines if "exception.stacktrace" in line["attributes"]]
    assert len(with_traceback) == 1
    failure = with_traceback[0]
    assert failure["severity_text"] == "ERROR"
    assert failure["attributes"]["event"] == "request.exception"
    assert failure["attributes"]["exception.type"] == "RuntimeError"
    assert failure["attributes"]["exception.message"] == "mock failure"
    assert "RuntimeError: mock failure" in failure["attributes"]["exception.stacktrace"]
    assert failure["attributes"]["route"] == "/api/raise"
    assert HEX32.fullmatch(failure["trace_id"])


def test_the_access_line_of_a_failed_request_records_500_at_error_without_a_traceback(lines):
    local_client(build_app()).get("/api/raise")

    access = one_access_line(lines)
    assert access["attributes"]["status"] == 500
    assert access["severity_text"] == "ERROR"
    assert "exception.stacktrace" not in access["attributes"]
    exception_line = events(lines, "request.exception")[0]
    assert access["trace_id"] == exception_line["trace_id"]
