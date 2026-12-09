"""The request ID and the access line: one ASGI middleware over every HTTP request and WebSocket.

For each request it
- picks a request ID (a caller's `X-Request-ID` only when it is 32 lowercase hex digits, else a new one)
  and makes it the current ID, so every log line the request causes carries it as `trace_id`;
- returns that ID in an `X-Request-ID` response header;
- logs one line when the request ends (`http.request`, or `websocket.end` for a WebSocket), with a `reason`
  attribute when `security.py` refused the request;
- logs an unhandled exception at ERROR with its traceback, then re-raises it so Starlette still answers 500.

It is plain ASGI, not `BaseHTTPMiddleware`, because that breaks streamed request bodies and WebSockets. It
only wraps `send` (and `receive` for a WebSocket, to see the close code), never buffers, and never reads a
body, a query string or any header except `X-Request-ID`. The line names the route's path template, never
the raw path, because a path can hold a credential (`/api/files/download/{ticket}`).
"""

from __future__ import annotations

import logging
import time
import uuid
from dataclasses import dataclass, field
from typing import Optional

from starlette.datastructures import Headers, MutableHeaders
from starlette.requests import HTTPConnection, Request
from starlette.responses import PlainTextResponse, Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send
from starlette.websockets import WebSocketDisconnect

from app.core import log_context
from app.core.log_context import log_event
from app.core.security import is_local

log = logging.getLogger("ledger.request")

REQUEST_ID_HEADER = "x-request-id"
# Where the middleware leaves the request's ID in the ASGI scope. Starlette's outer error layer answers an
# unhandled exception after this middleware has reset the context variable, so the handler reads it from here.
REQUEST_ID_SCOPE_KEY = "ledger.request_id"
HTTP_EVENT = "http.request"
WEBSOCKET_EVENT = "websocket.end"
EXCEPTION_EVENT = "request.exception"

# Labels for requests that have no route template of their own.
MCP_LABEL = "/api/mcp"
PAGE_LABEL = "<page>"
UNMATCHED_LABEL = "unmatched"
_API_PREFIX = "/api"
_SAFE_METHODS = frozenset({"GET", "HEAD"})
# Responses and the WebSocket accept carry headers, so these are the messages that get `X-Request-ID`.
_STAMPED = frozenset({"http.response.start", "websocket.http.response.start", "websocket.accept"})
_RESPONSE_STARTS = frozenset({"http.response.start", "websocket.http.response.start"})
# What a server sends when a WebSocket's application fails; used when the application raised.
_WEBSOCKET_INTERNAL_ERROR = 1011
_DEFAULT_CLOSE_CODE = 1000
_MILLISECONDS = 1000


@dataclass
class _Call:
    """What the middleware learns about one request while the application runs."""

    request_id: str
    started: float = field(default_factory=time.perf_counter)
    status: Optional[int] = None
    close_code: Optional[int] = None
    failed: bool = False


def _caller_request_id(scope: Scope) -> Optional[str]:
    return log_context.valid_request_id(Headers(scope=scope).get(REQUEST_ID_HEADER))


def route_label(scope: Scope) -> str:
    """The route's path template, or a fixed label when the request has none. Never the raw path.

    Starlette's own routes (the MCP endpoint, the built page's mount) may or may not put `route` in the scope,
    so those two are recognised by `endpoint`, which the router always sets once something matched.
    """
    template = getattr(scope.get("route"), "path", None)
    if template:
        return template
    path = scope.get("path", "")
    if "endpoint" in scope:
        if path == MCP_LABEL:
            return MCP_LABEL
        # The built page also receives unknown /api paths (and answers 404), so being outside /api matters.
        if path != _API_PREFIX and not path.startswith(_API_PREFIX + "/"):
            return PAGE_LABEL
    return UNMATCHED_LABEL


def access_level(method: str, status: int) -> int:
    """5xx is ERROR, 4xx WARNING, and a successful GET or HEAD DEBUG so the dashboard's polling stays quiet."""
    if status >= 500:
        return logging.ERROR
    if status >= 400:
        return logging.WARNING
    return logging.DEBUG if method in _SAFE_METHODS else logging.INFO


def _stamp(message: Message, request_id: str) -> Message:
    raw_headers = list(message.get("headers") or [])
    MutableHeaders(raw=raw_headers)[REQUEST_ID_HEADER] = request_id
    return {**message, "headers": raw_headers}


def _watching(send: Send, call: _Call) -> Send:
    async def watched_send(message: Message) -> None:
        kind = message["type"]
        if kind in _RESPONSE_STARTS:
            call.status = message["status"]
        elif kind == "websocket.close" and call.close_code is None:
            call.close_code = message.get("code", _DEFAULT_CLOSE_CODE)
        if kind in _STAMPED:
            message = _stamp(message, call.request_id)
        await send(message)

    return watched_send


def _watching_receive(receive: Receive, call: _Call) -> Receive:
    async def watched_receive() -> Message:
        message = await receive()
        if message["type"] == "websocket.disconnect" and call.close_code is None:
            call.close_code = message.get("code", _DEFAULT_CLOSE_CODE)
        return message

    return watched_receive


def _log_end(scope: Scope, call: _Call) -> None:
    route = route_label(scope)
    duration_ms = round((time.perf_counter() - call.started) * _MILLISECONDS, 1)
    local = is_local(HTTPConnection(scope))
    # Only a refused request has a reason; it is a fixed code from `security.Refusal`, never the credential.
    reason = scope.get(log_context.REFUSAL_SCOPE_KEY)
    refusal = {"reason": reason} if reason else {}
    if scope["type"] == "websocket":
        code = _WEBSOCKET_INTERNAL_ERROR if call.failed and call.close_code is None else call.close_code
        level = logging.ERROR if call.failed else logging.INFO
        log_event(
            log, level, WEBSOCKET_EVENT, f"WebSocket {route} closed",
            route=route, close_code=code, duration_ms=duration_ms, local=local, **refusal,
        )
        return
    method = scope["method"]
    # A response that never started is answered 500 by the server; an exception before the response did the same.
    status = call.status if call.status is not None else 500
    log_event(
        log, access_level(method, status), HTTP_EVENT, f"{method} {route} {status}",
        method=method, route=route, status=status, duration_ms=duration_ms, local=local, **refusal,
    )


async def unhandled_exception_handler(request: Request, exc: Exception) -> Response:
    """Answer an unhandled exception as Starlette would (plain-text 500), plus the request's `X-Request-ID`.

    Registered for `Exception`, which makes it Starlette's outermost error handler. That layer sends this
    response and then re-raises `exc` to the server, so the one traceback line (written by the middleware)
    and the server's own record are both unaffected by this handler. It logs nothing itself.
    """
    response = PlainTextResponse("Internal Server Error", status_code=500)
    request_id = request.scope.get(REQUEST_ID_SCOPE_KEY)
    if request_id:
        response.headers[REQUEST_ID_HEADER] = request_id
    return response


class RequestLogMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return
        call = _Call(request_id=_caller_request_id(scope) or uuid.uuid4().hex)
        scope[REQUEST_ID_SCOPE_KEY] = call.request_id
        token = log_context.set_request_id(call.request_id)
        # Only a WebSocket's `receive` is watched (for its close code); an HTTP body passes through untouched.
        inner_receive = _watching_receive(receive, call) if scope["type"] == "websocket" else receive
        try:
            await self.app(scope, inner_receive, _watching(send, call))
        except WebSocketDisconnect as disconnect:
            # The client hung up while the route was reading: that is how a connection ends, not a failure.
            if call.close_code is None:
                call.close_code = disconnect.code
            raise
        except Exception:
            call.failed = True
            attributes = {"route": route_label(scope)}
            if scope["type"] == "http":
                attributes["method"] = scope["method"]
            log_event(
                log, logging.ERROR, EXCEPTION_EVENT, "Unhandled exception while serving request",
                exc_info=True, **attributes,
            )
            raise
        finally:
            _log_end(scope, call)
            log_context.reset_request_id(token)
