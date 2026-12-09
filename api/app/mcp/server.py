"""The MCP server: one `MCPServer` per app, served as stateless JSON over streamable HTTP.

All use of the `mcp` SDK stays in this package, so an SDK upgrade touches only it.
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import AsyncIterator, Optional

from mcp.server.mcpserver import MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from starlette.responses import PlainTextResponse
from starlette.routing import Route
from starlette.types import ASGIApp, Receive, Scope, Send

from app.mcp import tools

MCP_PATH = "/api/mcp"
SERVER_NAME = "The Ledger"

# The SDK's own Host/Origin check (DNS-rebinding protection) is off: it only knows loopback
# hosts and would refuse a LAN address arriving through the gateway. `SecurityMiddleware` owns
# the host, locality and token checks for every `/api` path, this one included.
_TRANSPORT_SECURITY = TransportSecuritySettings(enable_dns_rebinding_protection=False)

_NOT_RUNNING = PlainTextResponse("The MCP server is not running.\n", status_code=503)


def build_server() -> MCPServer:
    """A new server. The read-only tools are registered on it."""
    root = logging.getLogger()
    handlers_before, level_before = list(root.handlers), root.level
    server = MCPServer(name=SERVER_NAME)
    # The SDK's constructor calls `logging.basicConfig`, which would put a second console handler on the root
    # logger (so every line is printed twice beside the one `configure` adds) and set its level. Undo both.
    for handler in list(root.handlers):
        if handler not in handlers_before:
            root.removeHandler(handler)
    root.setLevel(level_before)
    tools.register(server)
    return server


class McpEndpoint:
    """Serves one `MCPServer` at exactly `/api/mcp`, across any number of app startups.

    The SDK's session manager can run only once, but an app's lifespan can run more than once
    (tests start the same app repeatedly). So the route stays fixed and each `running()` builds
    a fresh SDK handler and session manager behind it. The SDK app is never mounted, because a
    mount at `/api/mcp` would redirect `POST /api/mcp` to `/api/mcp/`."""

    def __init__(self, server: MCPServer) -> None:
        self._server = server
        self._handler: Optional[ASGIApp] = None

    def route(self) -> Route:
        # An ASGI-callable endpoint: Starlette passes every method through to it.
        return Route(MCP_PATH, endpoint=self)

    @asynccontextmanager
    async def running(self) -> AsyncIterator[None]:
        sdk_app = self._server.streamable_http_app(
            streamable_http_path=MCP_PATH,
            json_response=True,
            stateless_http=True,
            transport_security=_TRANSPORT_SECURITY,
        )
        async with self._server.session_manager.run():
            self._handler = sdk_app.routes[0].app
            try:
                yield
            finally:
                self._handler = None

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        handler = self._handler
        if handler is None:
            await _NOT_RUNNING(scope, receive, send)
            return
        await handler(scope, receive, send)
