"""Portal terminals: who may use them, starting and ending sessions, and the WebSocket tickets.

The sessions themselves live in the session host process; `deps.terminal_host` is the client for it.
"""

from __future__ import annotations

import logging
from contextlib import contextmanager
from typing import Any, Callable, Iterator, Optional
from urllib.parse import urlsplit

from websockets.asyncio.client import ClientConnection

from app import deps
from app.core.terminal_host import DEFAULT_COLS, DEFAULT_ROWS
from app.domain.start_targets import StartTarget
from app.domain.terminal_connections import Connection
from app.domain.terminal_tickets import LOCAL_BOUND
from app.infra.terminal_host_client import (
    TerminalHostError,
    TerminalHostUnavailableError,
    TerminalSessionLimitError,
    TerminalSessionNotFoundError,
    TerminalSpawnFailedError,
)
from app.services import device_service, terminal_target_service
from app.services.errors import Conflict, Forbidden, NotFound, OperationFailed, Unavailable

log = logging.getLogger("ledger")

STATUS_RUNNING = "running"


def authorize(local: bool, device_credential: Optional[str]) -> str:
    """Who is calling: `local`, or the paired device's id. Another device needs a live device
    credential and Remote mode ready; the token already passed in the middleware."""
    if local:
        return LOCAL_BOUND
    if not deps.decisions.remote_mode_enabled():
        raise Forbidden("Remote mode is not ready")
    device_id = device_service.resolve_credential(device_credential)
    if device_id is None:
        raise Forbidden("this device is not paired or has not proven its key")
    return device_id


@contextmanager
def _host_errors() -> Iterator[None]:
    try:
        yield
    except TerminalSessionLimitError as err:
        raise Conflict(f"the limit of portal sessions is reached: {err}") from err
    except TerminalSessionNotFoundError as err:
        raise NotFound("no such terminal session") from err
    except TerminalSpawnFailedError as err:
        raise OperationFailed(f"could not start Claude Code: {err}") from err
    except TerminalHostUnavailableError as err:
        raise Unavailable(str(err)) from err
    except TerminalHostError as err:
        raise OperationFailed(str(err)) from err


def list_targets() -> list[StartTarget]:
    return terminal_target_service.list_targets()


async def list_sessions() -> list[dict[str, Any]]:
    with _host_errors():
        return await deps.terminal_host.list_sessions()


async def start_session(
    target_id: str, caller: str, cols: int = DEFAULT_COLS, rows: int = DEFAULT_ROWS
) -> dict[str, Any]:
    target = terminal_target_service.resolve_target(target_id)
    if target is None:
        raise NotFound("no such start target")
    mapping = {"target_id": target.id, "path": target.path, "guard_root": target.guard_root, "label": target.label}
    with _host_errors():
        session = await deps.terminal_host.start(mapping, caller, cols, rows)
    log.info("terminal op=start session=%s target=%s by=%s", session.get("id"), target.id, caller)
    return session


async def end_session(session_id: str, caller: str) -> dict[str, Any]:
    with _host_errors():
        session = await deps.terminal_host.end(session_id)
    log.info("terminal op=end session=%s by=%s", session_id, caller)
    return session


async def issue_ticket(session_id: str, caller: str) -> tuple[str, float]:
    sessions = await list_sessions()
    if not any(s.get("id") == session_id for s in sessions):
        raise NotFound("no such terminal session")
    return deps.terminal_tickets.issue(session_id, caller)


async def running_session_ids() -> set[str]:
    """Ids of the running portal sessions, for the live list. Never starts the host and never fails:
    a host that can't be reached just means no terminal buttons."""
    try:
        sessions = await deps.terminal_host.list_sessions_if_running()
    except TerminalHostError as err:
        log.info("terminal op=live_lookup result=host_unreachable error=%s", err)
        return set()
    return {s["id"] for s in sessions if s.get("status") == STATUS_RUNNING}


def origin_matches_host(origin: Optional[str], host: Optional[str]) -> bool:
    """A browser WebSocket always sends `Origin`; the page that opened it must be served from `Host`."""
    if not origin or not host:
        return False
    return urlsplit(origin).netloc.lower() == host.lower()


def redeem_ticket(ticket: Optional[str], session_id: str, connection_is_local: bool) -> Optional[str]:
    """Who the WebSocket may act as (`local` or a device id), or None to refuse it.

    The ticket is used up even when another check then refuses. A `local` ticket also needs the
    connection itself to be local, and a device ticket needs Remote mode ready."""
    if not ticket:
        return None
    bound_to = deps.terminal_tickets.redeem(ticket, session_id)
    if bound_to is None:
        return None
    if bound_to == LOCAL_BOUND:
        return bound_to if connection_is_local else None
    return bound_to if deps.decisions.remote_mode_enabled() else None


async def attach(session_id: str) -> ClientConnection:
    with _host_errors():
        return await deps.terminal_host.attach(session_id)


def register_connection(session_id: str, caller: str, close: Callable[[str], None]) -> Connection:
    device_id = None if caller == LOCAL_BOUND else caller
    return deps.terminal_connections.register(session_id, device_id, close)


def unregister_connection(connection: Connection) -> None:
    deps.terminal_connections.unregister(connection)


def _close_device_connections(device_id: str) -> None:
    deps.terminal_connections.close_device(device_id)


def _open_sessions(device_id: str) -> list[str]:
    return deps.terminal_connections.open_sessions(device_id)


def connect_device_events() -> None:
    """Wire the device list and revokes to the connection registry. Safe to call twice."""
    device_service.on_revoke(_close_device_connections)
    device_service.set_open_sessions_provider(_open_sessions)

