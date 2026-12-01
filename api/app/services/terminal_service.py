"""Portal terminals: who may use them, starting and ending sessions, and the WebSocket tickets.

The sessions themselves live in the session host process; `deps.terminal_host` is the client for it.
"""

from __future__ import annotations

import asyncio
import logging
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Callable, Iterator, Optional
from urllib.parse import urlsplit

from websockets.asyncio.client import ClientConnection

from app import deps
from app.core.terminal_host import DEFAULT_COLS, DEFAULT_ROWS, MODE_NEW, MODE_RESUME
from app.domain import start_targets
from app.domain.new_worktree import NewWorktree
from app.domain.start_targets import StartTarget
from app.domain.terminal_connections import Connection
from app.domain.terminal_link import link_live_to_terminals
from app.domain.terminal_tickets import LOCAL_BOUND
from app.infra import process_tree
from app.infra.terminal_host_client import (
    TerminalHostError,
    TerminalHostUnavailableError,
    TerminalSessionLimitError,
    TerminalSessionNotFoundError,
    TerminalSpawnFailedError,
)
from app.repositories import claude_transcripts
from app.services import device_service, terminal_target_service
from app.services.errors import Conflict, Forbidden, InvalidInput, NotFound, OperationFailed, ServiceError, Unavailable

log = logging.getLogger("ledger")

STATUS_RUNNING = "running"
STATUS_EXITED = "exited"
ORIGIN_PORTAL = "portal"
ORIGIN_TERMINAL = "terminal"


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


def list_targets() -> list[tuple[StartTarget, bool]]:
    """Each start target with whether a live session already runs in its folder (the Continue warning)."""
    live_folders = deps.live.live_cwds()
    return [
        (target, start_targets.has_live_session(target, live_folders))
        for target in terminal_target_service.list_targets()
    ]


async def list_sessions() -> list[dict[str, Any]]:
    with _host_errors():
        return await deps.terminal_host.list_sessions()


async def list_all_sessions() -> list[dict[str, Any]]:
    """Every row of the Terminals list: portal sessions, then live sessions no portal terminal runs
    (started in the user's own console), then recently ended ones from the session memory.

    A portal session wins: a live or remembered session it runs is not listed again. Portal rows keep
    their fields and gain `origin`, `session_id` (the Live session it runs, or None) and `folder_exists`.
    Terminal rows carry no exit code.
    """
    portal = await list_sessions()
    live_items = await asyncio.to_thread(deps.live.get)
    links = await link_terminals(live_items, portal)
    live_id_by_terminal = {terminal_id: live_id for live_id, terminal_id in links.items()}
    rows = [
        {**s, "origin": ORIGIN_PORTAL, "session_id": live_id_by_terminal.get(s["id"]),
         "folder_exists": _folder_exists(s.get("cwd"))}
        for s in portal
    ]
    portal_ids = {s["id"] for s in portal}
    for item in live_items:
        if item["session_id"] in links:
            continue
        folder = await asyncio.to_thread(deps.live.cwd_for, item["session_id"])
        rows.append(_terminal_row(item["session_id"], item["project"], STATUS_RUNNING, item["started_at"], None, folder))
    live_ids = {item["session_id"] for item in live_items}
    for gone in deps.session_memory.ended():
        if gone.terminal_id is not None or gone.session_id in portal_ids or gone.session_id in live_ids:
            continue
        rows.append(_terminal_row(gone.session_id, gone.label, STATUS_EXITED, gone.started_at,
                                  gone.ended_at.isoformat(), gone.folder))
    return rows


def _terminal_row(
    session_id: str, label: str, status: str, started_at: Optional[str], ended_at: Optional[str], folder: Optional[str]
) -> dict[str, Any]:
    return {"id": session_id, "origin": ORIGIN_TERMINAL, "session_id": session_id, "label": label,
            "status": status, "started_at": started_at, "ended_at": ended_at, "folder_exists": _folder_exists(folder)}


def _folder_exists(folder: Optional[str]) -> bool:
    return bool(folder) and Path(folder).is_dir()


async def start_session(
    target_id: str,
    caller: str,
    cols: int = DEFAULT_COLS,
    rows: int = DEFAULT_ROWS,
    mode: str = MODE_NEW,
    new_worktree: Optional[NewWorktree] = None,
) -> dict[str, Any]:
    """Start a session in the offered target. With `new_worktree`, the target is a project: the worktree
    is created first and the session starts in it. A failed start keeps the worktree and names its path."""
    if new_worktree is None:
        target = terminal_target_service.resolve_target(target_id)
        if target is None:
            raise NotFound("no such start target")
        return await _start_in(target, caller, cols, rows, mode)
    target = await asyncio.to_thread(terminal_target_service.create_worktree, target_id, new_worktree)
    try:
        return await _start_in(target, caller, cols, rows, mode)
    except ServiceError as err:
        raise type(err)(f"{err} The new worktree was kept at {target.path}.") from err


async def resume_session(
    session_id: str, caller: str, cols: int = DEFAULT_COLS, rows: int = DEFAULT_ROWS
) -> dict[str, Any]:
    """Start `claude --resume <session_id>` in the exact folder the session ran in.

    The folder comes from the server's own records, never the client. It must equal or sit inside a
    current start target; the session is guarded by that target's root."""
    folder = await asyncio.to_thread(_recorded_folder, session_id)
    if folder is None:
        raise NotFound("unknown session")
    target = start_targets.containing_target(terminal_target_service.list_targets(), folder)
    if target is None:
        raise Forbidden("the session's folder is not a listed project or one of its worktrees")
    if not Path(folder).is_dir():
        raise InvalidInput("the session's folder no longer exists")
    exact = StartTarget(
        id=start_targets.target_id(folder), path=start_targets.normalize_path(folder), label=target.label,
        kind=target.kind, project_path=target.project_path, guard_root=target.guard_root,
    )
    return await _start_in(exact, caller, cols, rows, MODE_RESUME, resume_id=session_id)


def _recorded_folder(session_id: str) -> Optional[str]:
    """Where a session ran: the live registry, else the remembered ended sessions, else its transcript."""
    live_cwd = deps.live.cwd_for(session_id)
    if live_cwd:
        return live_cwd
    remembered = next((s for s in deps.session_memory.ended() if s.session_id == session_id), None)
    if remembered is not None and remembered.folder:
        return remembered.folder
    transcript = next(iter(claude_transcripts.load_transcripts([session_id])), None)
    return transcript.cwd if transcript and transcript.cwd else None


async def _start_in(
    target: StartTarget, caller: str, cols: int, rows: int, mode: str, resume_id: Optional[str] = None
) -> dict[str, Any]:
    mapping = {"target_id": target.id, "path": target.path, "guard_root": target.guard_root, "label": target.label}
    with _host_errors():
        session = await deps.terminal_host.start(mapping, caller, cols, rows, mode, resume_id)
    log.info("terminal op=start session=%s target=%s mode=%s by=%s", session.get("id"), target.id, mode, caller)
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


async def sessions_if_host_running() -> list[dict[str, Any]]:
    """The portal sessions, for the live list. Never starts the host and never fails: a host that can't
    be reached just means no terminal buttons."""
    try:
        return await deps.terminal_host.list_sessions_if_running()
    except TerminalHostError as err:
        log.info("terminal op=live_lookup result=host_unreachable error=%s", err)
        return []


async def link_terminals(
    live_items: list[dict[str, Any]], portal_sessions: list[dict[str, Any]]
) -> dict[str, str]:
    """Live session id -> terminal id: the one place that decides which Live entry a portal terminal
    runs (see `domain.terminal_link`). Used by the Live list and the terminals list."""
    running = [s for s in portal_sessions if s.get("status") == STATUS_RUNNING]
    ids = {s["id"] for s in running}
    needs_ancestry = bool(running) and any(item["session_id"] not in ids for item in live_items)
    parents = await asyncio.to_thread(process_tree.parent_pids) if needs_ancestry else {}
    links = link_live_to_terminals(live_items, running, parents)
    for live_id, terminal_id in links.items():
        # So the session memory never lists the session as a terminal one once it has ended.
        deps.session_memory.note_terminal(live_id, terminal_id)
    return links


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


def _clear_device_auto_approve(device_id: str) -> None:
    deps.decisions.clear_auto_approve_by(device_id)


def connect_device_events() -> None:
    """Wire the device list and revokes to the connection registry and to the auto-approve a device
    set. Safe to call twice."""
    device_service.on_revoke(_close_device_connections)
    device_service.on_revoke(_clear_device_auto_approve)
    device_service.set_open_sessions_provider(_open_sessions)

