"""Access control for the API: one ASGI middleware over every request.

A request is *local* only when it comes from a loopback address and carries no
proxy marker (a tunnel or reverse proxy on this machine also connects from
loopback). Local requests need no token but must name a loopback host, so a web
page can't reach the app by rebinding its own DNS name to 127.0.0.1. Everything
else must present the access token as `Authorization: Bearer <token>` — the
frontend (always same-origin with the API, via its own dev/preview proxy or the
gateway) is what turns a sign-in link's `?token=` into that header; the API itself
has no query or cookie handling for it. The token exists only while Remote mode is
on (see `deps.make_remote`); with none, every non-local request is refused. The one exception is
the built web page: a GET or HEAD outside `/api` needs no token (the page holds no data, and its
script is what attaches the token to API calls), though a local one still has to name a loopback
host. State-changing requests must also carry a
custom header, which a page on another site can't add without a CORS preflight —
and with no `CORSMiddleware` registered at all, every such preflight fails.

`/api/mcp` (and paths under it) is the one path with its own rules, for MCP clients such as Claude
Code. A request there is refused with 403 if it carries an `Origin` header (browsers always send
one cross-site) or is a `POST` whose content type is not JSON, so no web page can call it. A local
request then follows the loopback-host rule with no key. A non-local one is served only while Remote
mode is on and the bearer value is an MCP key; the access token is not accepted there, and an MCP
key is accepted nowhere else. The `X-Requested-With` check is skipped on this path only, because the
JSON-only rule does its job.

Whenever it refuses a request or a WebSocket it also leaves a `Refusal` code in the ASGI scope (key
`log_context.REFUSAL_SCOPE_KEY`) for the access line. The code names the check, never the credential.

When it accepts a non-local caller's MCP key it leaves the key's ID in the scope (key `MCP_KEY_SCOPE_KEY`), so
the MCP tool-call log line can name the client. A local caller has no key and leaves nothing.
"""

from __future__ import annotations

import hmac
import re
import secrets
from enum import Enum
from typing import Callable, Optional

from starlette.requests import HTTPConnection, Request
from starlette.responses import PlainTextResponse, Response
from starlette.types import ASGIApp, Receive, Scope, Send

from app.core.log_context import REFUSAL_SCOPE_KEY

CSRF_HEADER = "x-requested-with"
CSRF_VALUE = "ledger"

LOOPBACK_CLIENTS = frozenset({"127.0.0.1", "::1", "::ffff:127.0.0.1"})
FORWARD_HEADERS = ("forwarded", "x-forwarded-for", "x-real-ip")
# The one address that works without the bearer token: a file-drop download link. The ticket in the
# path is the credential (single-use, expires in a minute) and the route redeems it; this is only
# the shape match that lets the request reach that route.
_DOWNLOAD_LINK = re.compile(r"^/api/files/download/[A-Za-z0-9_-]{16,128}$")
# The one WebSocket the app serves: a portal terminal. The ticket in the query string is the credential
# (browsers cannot set headers on a WebSocket) and the route redeems it; this is only the shape match.
_TERMINAL_SOCKET = re.compile(r"^/api/terminals/[A-Za-z0-9_-]{1,64}/ws$")
_API_PREFIX = "/api"
# `/api/mcp-keys` is not under it: that is an ordinary local-only route.
_MCP_PATH = "/api/mcp"
# The ASGI scope key under which `_check_mcp` leaves the ID of the MCP key it accepted (never the key value).
MCP_KEY_SCOPE_KEY = "ledger.mcp_key_id"
_JSON_TYPE = "application/json"
_SAFE_METHODS = frozenset({"GET", "HEAD"})
_LOOPBACK_HOST = re.compile(r"^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$", re.IGNORECASE)

UNAUTHORIZED_MESSAGE = (
    "Unauthorized.\n"
    "Open the address printed when the server started (it ends in ?token=...) "
    "on this device to sign in.\n"
)
MCP_UNAUTHORIZED_MESSAGE = "Unauthorized.\nAn MCP key is needed here, and Remote mode must be on.\n"


class Refusal(str, Enum):
    """Why a request or WebSocket was refused. Left in the scope for the access line; never changes the answer."""

    NO_TOKEN = "no_token"  # a non-local request with no valid access token (missing or wrong)
    BAD_HOST = "bad_host"  # a local request that does not name a loopback host
    MISSING_CSRF_HEADER = "missing_csrf_header"
    MCP_ORIGIN = "mcp_origin"  # a browser calling the MCP address
    MCP_NOT_JSON = "mcp_not_json"
    MCP_KEY_INVALID = "mcp_key_invalid"  # no valid MCP key, or Remote mode is off
    WEBSOCKET_REFUSED = "websocket_refused"  # any WebSocket the gate closes with 1008


def _refuse(scope: Scope, reason: Refusal, response: Response) -> Response:
    scope[REFUSAL_SCOPE_KEY] = reason.value
    return response


def new_token() -> str:
    """A fresh access token (256 bits). Held in memory for one Remote mode session, never stored."""
    return secrets.token_urlsafe(32)


def is_local(request: HTTPConnection) -> bool:
    client = request.client
    if client is None or client.host not in LOOPBACK_CLIENTS:
        return False
    return not any(name in request.headers for name in FORWARD_HEADERS)


def _matches(token: Optional[str], supplied: Optional[str]) -> bool:
    if not token or not supplied:
        return False
    return hmac.compare_digest(token.encode("utf-8"), supplied.encode("utf-8"))


def _is_download_link(request: Request) -> bool:
    return request.method == "GET" and _DOWNLOAD_LINK.match(request.url.path) is not None


def _is_page_read(request: Request) -> bool:
    """A GET or HEAD for something that is not the API: the built page and its files."""
    path = request.url.path
    outside_api = path != _API_PREFIX and not path.startswith(_API_PREFIX + "/")
    return request.method in _SAFE_METHODS and outside_api


def _bearer(request: Request) -> Optional[str]:
    scheme, _, credential = request.headers.get("authorization", "").partition(" ")
    return credential.strip() if scheme.lower() == "bearer" else None


def _is_mcp_path(path: str) -> bool:
    return path == _MCP_PATH or path.startswith(_MCP_PATH + "/")


def _is_json_content(request: Request) -> bool:
    media_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    return media_type == _JSON_TYPE


def _resolves_nothing(presented: str) -> Optional[str]:
    return None


class SecurityMiddleware:
    def __init__(
        self,
        app: ASGIApp,
        token: Callable[[], Optional[str]],
        resolve_key: Callable[[str], Optional[str]] = _resolves_nothing,
    ) -> None:
        self.app = app
        # Looked up per request: the token changes each time Remote mode turns on or off.
        self._token = token
        # Turns a presented MCP key into its id (or None); `core` cannot import the service that knows keys.
        self._resolve_key = resolve_key

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "websocket":
            if not self._allows_websocket(scope):
                # Any other WebSocket is refused rather than left unguarded.
                scope[REFUSAL_SCOPE_KEY] = Refusal.WEBSOCKET_REFUSED.value
                await send({"type": "websocket.close", "code": 1008})
                return
            await self.app(scope, receive, send)
            return
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        request = Request(scope)
        refusal = self._check(request)
        if refusal is None:
            await self.app(scope, receive, send)
        else:
            await refusal(scope, receive, send)

    def _allows_websocket(self, scope: Scope) -> bool:
        if _TERMINAL_SOCKET.match(scope.get("path", "")) is None:
            return False
        connection = HTTPConnection(scope)
        if is_local(connection):
            return _LOOPBACK_HOST.match(connection.headers.get("host", "")) is not None
        # Another device only has a token while Remote mode is on; the ticket is checked by the route.
        return self._token() is not None

    def _check_mcp(self, request: Request) -> Optional[Response]:
        scope = request.scope
        if "origin" in request.headers:
            return _refuse(
                scope, Refusal.MCP_ORIGIN,
                PlainTextResponse("Forbidden: browsers may not call this address.\n", status_code=403),
            )
        if request.method == "POST" and not _is_json_content(request):
            return _refuse(
                scope, Refusal.MCP_NOT_JSON,
                PlainTextResponse("Forbidden: send the body as application/json.\n", status_code=403),
            )
        if is_local(request):
            if not _LOOPBACK_HOST.match(request.headers.get("host", "")):
                return _refuse(
                    scope, Refusal.BAD_HOST,
                    PlainTextResponse("Forbidden: this address must be opened as localhost.\n", status_code=403),
                )
            return None
        remote_mode_on = self._token() is not None
        key_id = self._resolve_key(_bearer(request) or "") if remote_mode_on else None
        if key_id is None:
            return _refuse(scope, Refusal.MCP_KEY_INVALID, PlainTextResponse(MCP_UNAUTHORIZED_MESSAGE, status_code=401))
        scope[MCP_KEY_SCOPE_KEY] = key_id
        return None

    def _check(self, request: Request) -> Optional[Response]:
        if _is_mcp_path(request.url.path):
            return self._check_mcp(request)
        scope = request.scope
        token = self._token()
        if is_local(request):
            if not _LOOPBACK_HOST.match(request.headers.get("host", "")):
                return _refuse(
                    scope, Refusal.BAD_HOST,
                    PlainTextResponse("Forbidden: this address must be opened as localhost.\n", status_code=403),
                )
        elif not (_matches(token, _bearer(request)) or _is_download_link(request) or _is_page_read(request)):
            return _refuse(scope, Refusal.NO_TOKEN, PlainTextResponse(UNAUTHORIZED_MESSAGE, status_code=401))

        if request.method not in _SAFE_METHODS and request.headers.get(CSRF_HEADER) != CSRF_VALUE:
            return _refuse(
                scope, Refusal.MISSING_CSRF_HEADER,
                PlainTextResponse(f"Forbidden: send the header {CSRF_HEADER}: {CSRF_VALUE}.\n", status_code=403),
            )
        return None
