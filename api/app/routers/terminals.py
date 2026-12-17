"""Portal terminals: the start targets, the sessions, and the WebSocket that shows one."""

from __future__ import annotations

import asyncio
from typing import Annotated, Optional

from fastapi import APIRouter, Header, Query, Request, WebSocket

from app.core.security import is_local
from app.routers.terminal_relay import Viewer
from app.schemas.common import SessionId
from app.schemas.terminals import (
    ChangesList,
    FileDiffBody,
    ResumeBody,
    StartBody,
    StartFreshBody,
    TaskOutput,
    history_json,
    session_row_json,
    target_json,
    ticket_json,
)
from app.services import message_service, terminal_service
from app.services.errors import NotFound, ServiceError

router = APIRouter()

DeviceHeader = Annotated[Optional[str], Header(alias="x-ledger-device")]
POLICY_VIOLATION = 1008
INTERNAL_ERROR = 1011
MAX_CLOSE_REASON = 100
MAX_CHANGED_PATH = 4096


def _caller(request: Request, device: Optional[str]) -> str:
    """`local` or the paired device's id; 403 for anything else (see terminal_service.authorize)."""
    return terminal_service.authorize(is_local(request), device)


@router.get("/api/terminals/targets")
def get_targets(request: Request, x_ledger_device: DeviceHeader = None) -> dict:
    _caller(request, x_ledger_device)
    return {"targets": [target_json(t, live) for t, live in terminal_service.list_targets()]}


@router.get("/api/terminals")
async def get_terminals(request: Request, x_ledger_device: DeviceHeader = None) -> dict:
    _caller(request, x_ledger_device)
    listing = await terminal_service.list_with_counts()
    return {**listing, "sessions": [session_row_json(row) for row in listing["sessions"]]}


@router.post("/api/terminals")
async def post_terminal(body: StartBody, request: Request, x_ledger_device: DeviceHeader = None) -> dict:
    caller = _caller(request, x_ledger_device)
    new_worktree = body.new_worktree.to_request() if body.new_worktree else None
    return await terminal_service.start_session(
        body.target_id, caller, body.cols, body.rows, body.mode, new_worktree, body.permission_mode
    )


@router.get("/api/terminals/sessions/{session_id}/state")
async def get_session_state(session_id: SessionId, request: Request, x_ledger_device: DeviceHeader = None) -> dict:
    _caller(request, x_ledger_device)
    return await terminal_service.session_state(session_id)


@router.post("/api/terminals/resume")
async def post_resume(body: ResumeBody, request: Request, x_ledger_device: DeviceHeader = None) -> dict:
    caller = _caller(request, x_ledger_device)
    return await terminal_service.resume_session(body.session_id, caller, body.cols, body.rows)


@router.post("/api/terminals/{session_id}/start-fresh")
async def post_start_fresh(
    session_id: SessionId, body: StartFreshBody, request: Request, x_ledger_device: DeviceHeader = None
) -> dict:
    caller = _caller(request, x_ledger_device)
    return await terminal_service.start_fresh(session_id, caller, body.cols, body.rows)


@router.get("/api/terminals/{session_id}/history")
async def get_history(
    session_id: str,
    request: Request,
    before: Annotated[Optional[int], Query(ge=0)] = None,
    limit: Annotated[int, Query(ge=1, le=message_service.HISTORY_LIMIT)] = message_service.HISTORY_LIMIT,
    x_ledger_device: DeviceHeader = None,
) -> dict:
    _caller(request, x_ledger_device)
    page = await terminal_service.history(session_id, before, limit)
    return history_json(page.messages, page.next_before)


# Both routes have a fixed second segment, so they cannot clash with `DELETE /{session_id}` or `/history`.
# The `path` query value is never logged: the request log holds the route template only.
@router.get("/api/terminals/{session_id}/changes", response_model=ChangesList)
async def get_changes(session_id: str, request: Request, x_ledger_device: DeviceHeader = None) -> dict:
    _caller(request, x_ledger_device)
    return await terminal_service.session_changes(session_id)


@router.get("/api/terminals/{session_id}/changes/diff", response_model=FileDiffBody)
async def get_changes_diff(
    session_id: str,
    request: Request,
    path: Annotated[str, Query(min_length=1, max_length=MAX_CHANGED_PATH)],
    x_ledger_device: DeviceHeader = None,
) -> dict:
    _caller(request, x_ledger_device)
    return await terminal_service.session_file_diff(session_id, path)


@router.get("/api/terminals/{session_id}/tasks/{task_id}/output", response_model=TaskOutput)
async def get_task_output(
    session_id: str, task_id: str, request: Request, x_ledger_device: DeviceHeader = None
) -> dict:
    _caller(request, x_ledger_device)
    return await terminal_service.task_output(session_id, task_id)


@router.delete("/api/terminals/{session_id}")
async def delete_terminal(session_id: str, request: Request, x_ledger_device: DeviceHeader = None) -> dict:
    caller = _caller(request, x_ledger_device)
    return await terminal_service.end_session(session_id, caller)


@router.post("/api/terminals/{session_id}/ticket")
async def post_ticket(session_id: str, request: Request, x_ledger_device: DeviceHeader = None) -> dict:
    caller = _caller(request, x_ledger_device)
    ticket, expires_at = await terminal_service.issue_ticket(session_id, caller)
    return ticket_json(ticket, expires_at)


@router.websocket("/api/terminals/{session_id}/ws")
async def terminal_socket(
    websocket: WebSocket, session_id: str, ticket: Annotated[Optional[str], Query()] = None
) -> None:
    # Reachable without the bearer token (see security.py): the ticket is the credential.
    if not terminal_service.origin_matches_host(
        websocket.headers.get("origin"), websocket.headers.get("host")
    ):
        await websocket.close(POLICY_VIOLATION)
        return
    caller = terminal_service.redeem_ticket(ticket, session_id, is_local(websocket))
    if caller is None:
        await websocket.close(POLICY_VIOLATION)
        return
    try:
        host = await terminal_service.attach(session_id)
    except NotFound:
        await websocket.close(POLICY_VIOLATION)
        return
    except ServiceError as err:
        await websocket.close(INTERNAL_ERROR, reason=str(err)[:MAX_CLOSE_REASON])
        return
    await websocket.accept()
    viewer = Viewer(websocket, host, is_local(websocket))
    loop = asyncio.get_running_loop()

    def close(reason: str) -> None:
        # Called from any thread (a revoke, or Remote mode turning off); the socket lives on this loop.
        asyncio.run_coroutine_threadsafe(viewer.close_with_reason(reason), loop)

    connection = terminal_service.register_connection(session_id, caller, close)
    try:
        await viewer.run()
    finally:
        terminal_service.unregister_connection(connection)
