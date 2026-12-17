"""The FastAPI app: middleware, startup/shutdown and the routers."""

from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import FastAPI
from starlette.exceptions import HTTPException
from starlette.middleware.gzip import GZipMiddleware
from starlette.staticfiles import StaticFiles

from app import checkpoint_loop, deps, handover_loop, refresh
from app.core import instance, log_setup
from app.core.config import parse_settings
from app.core.log_context import log_event
from app.core.request_log import RequestLogMiddleware, unhandled_exception_handler
from app.core.security import SecurityMiddleware
from app.mcp import server as mcp_server
from app.routers.errors import register_error_handlers
from app.services import mcp_key_service, settings_service, terminal_service
from app.routers import auto_approve, decisions, devices, files, live, mcp_keys, meta, overview, projects, remote_mode, session_log, sessions, settings, terminals, transcripts, widget

log = logging.getLogger(__name__)

APP_START_EVENT = "app.start"

terminal_service.connect_device_events()


def _log_start(setup: log_setup.LogSetup) -> None:
    """The one `app.start` line: who is running (process, role, version) and where the log goes."""
    copy = instance.current()
    attributes = {
        "pid": os.getpid(),
        "role": copy.role,
        "level": setup.level,
        "log_file": str(setup.file) if setup.file is not None else None,
    }
    if copy.version is not None:
        attributes["version"] = copy.version
    log_event(log, logging.INFO, APP_START_EVENT, "Backend started", **attributes)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # First, and here rather than at import: this runs once in the process that serves requests, which in
    # reload mode is the child that never runs cli.main().
    _log_start(log_setup.configure("backend"))
    if deps.remote is None:
        env_settings = parse_settings([])
        deps.remote = deps.make_remote(
            env_settings.port, env_settings.frontend_port, settings_service.get_remote_mode_seconds
        )
    # Remote mode starts off, so a gateway an earlier backend left running is closed now.
    await asyncio.to_thread(deps.remote.stop_leftovers)

    await asyncio.to_thread(refresh.startup_snapshot)
    task = asyncio.create_task(refresh.refresh_loop())
    checkpoints_task = asyncio.create_task(checkpoint_loop.checkpoint_loop())
    handovers_task = asyncio.create_task(handover_loop.handover_loop())
    try:
        # The SDK's own app is not mounted, so nothing else would start its session manager.
        async with app.state.mcp.running():
            yield
    finally:
        task.cancel()
        checkpoints_task.cancel()
        handovers_task.cancel()


_ROUTERS = (meta, remote_mode, live, transcripts, sessions, session_log, decisions, auto_approve, devices, mcp_keys, files, projects, overview, settings, terminals, widget)


class BuiltPage(StaticFiles):
    """The built web interface: a file when one matches, else `index.html`, so a deep link reloads.

    `/api` and everything under it never falls through to the page, so an unknown API path is a 404."""

    async def get_response(self, path: str, scope):
        # StaticFiles hands over an OS-normalised path, so on Windows the separator is a backslash.
        url_path = path.replace("\\", "/")
        if url_path == "api" or url_path.startswith("api/"):
            raise HTTPException(status_code=404)
        try:
            return await super().get_response(path, scope)
        except HTTPException as err:
            if err.status_code != 404:
                raise
            return await super().get_response("index.html", scope)


def create_app(*, stable: Optional[bool] = None, dist_dir: Optional[Path] = None) -> FastAPI:
    """The app. A stable copy that has a built `web/dist/index.html` also serves that page, mounted
    after every router; a dev copy never does. Both arguments default from the repo and are only
    passed by tests."""
    app = FastAPI(
        title="The Ledger",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        lifespan=lifespan,
    )

    app.add_middleware(GZipMiddleware, minimum_size=1024)
    app.add_middleware(SecurityMiddleware, token=lambda: deps.access_token, resolve_key=mcp_key_service.resolve)
    # Last, so it is outermost: it sees refusals from the security checks and stamps their responses.
    app.add_middleware(RequestLogMiddleware)
    # Starlette's outer error layer answers an unhandled exception outside the middleware above, so this
    # handler adds the request ID to that 500. It still re-raises to the server afterwards.
    app.add_exception_handler(Exception, unhandled_exception_handler)

    register_error_handlers(app)
    for module in _ROUTERS:
        app.include_router(module.router)

    # Before the built page below, so the page never shadows it.
    app.state.mcp = mcp_server.McpEndpoint(mcp_server.build_server())
    app.router.routes.append(app.state.mcp.route())

    is_stable = instance.is_stable() if stable is None else stable
    dist = instance.REPO_ROOT / "web" / "dist" if dist_dir is None else dist_dir
    if is_stable and (dist / "index.html").is_file():
        app.mount("/", BuiltPage(directory=dist, html=True), name="web")
    return app


app = create_app()
