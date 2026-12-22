"""A session's messages, and the flags on them."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query, Request
from starlette.concurrency import run_in_threadpool

from app.core.security import is_local
from app.schemas.common import SessionId
from app.schemas.session_log import FlagIssueBody, MessageFlagBody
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
    return await run_in_threadpool(
        service.flag_message, session_id, body.index, body.ending, body.note, body.target_id, body.title, body.body
    )


@router.delete("/api/message-flags/{flag_id}")
def delete_message_flag(flag_id: int, request: Request) -> dict:
    _local_only(request)
    service.remove_flag(flag_id)
    return {"deleted": flag_id}


@router.put("/api/message-flags/{flag_id}/issue")
def put_message_flag_issue(flag_id: int, body: FlagIssueBody, request: Request) -> dict:
    _local_only(request)
    return {"flag": service.tag_to_issue(flag_id, body.issue_id, body.evidence_note)}


@router.delete("/api/message-flags/{flag_id}/issue")
def delete_message_flag_issue(flag_id: int, request: Request) -> dict:
    _local_only(request)
    return {"flag": service.untag(flag_id)}
