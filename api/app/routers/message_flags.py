"""A session's messages, and the flags on them."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query, Request
from starlette.concurrency import run_in_threadpool

from app.core.security import is_local
from app.schemas.common import SessionId
from app.schemas.session_log import MessageFlagBody
from app.services import message_flag_service as service

router = APIRouter()


def _local_only(request: Request) -> None:
    # A valid token widens what a remote device can read, but never lets it change a flag.
    if not is_local(request):
        raise HTTPException(status_code=403, detail="this change requires a local request")


@router.get("/api/sessions/{session_id}/messages")
async def get_messages(
    session_id: SessionId,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=service.DEFAULT_PAGE, ge=1, le=service.MAX_PAGE),
) -> dict:
    return await run_in_threadpool(service.list_messages, session_id, offset, limit)


@router.post("/api/sessions/{session_id}/message-flags", status_code=201)
async def post_message_flag(session_id: SessionId, body: MessageFlagBody, request: Request) -> dict:
    _local_only(request)
    github_issue = body.github_issue.model_dump() if body.github_issue is not None else None
    return await run_in_threadpool(
        service.flag_message, session_id, body.index, body.kind, body.note, github_issue, body.issue_links
    )
