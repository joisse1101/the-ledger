"""Follow-ups: list and read them, flag a session, link, Mark done, Reopen, Undo, Restore and write a GitHub issue.

Writes are for this PC only; reads follow the normal access rules and record nothing."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Query, Request
from starlette.concurrency import run_in_threadpool

from app.core.security import is_local
from app.schemas.common import SESSION_ID_PATTERN
from app.schemas.follow_ups import ActionBody, DraftBody, FlagSessionBody, GithubIssueBody, LinkBody
from app.services import follow_up_service as service, issue_service

router = APIRouter()


def _local_only(request: Request) -> None:
    # A valid token widens what a remote device can read, but never lets it change a follow-up.
    if not is_local(request):
        raise HTTPException(status_code=403, detail="this change requires a local request")


@router.get("/api/follow-ups")
async def get_follow_ups(
    status: Optional[str] = None,
    kind: Optional[str] = None,
    session_id: Optional[str] = Query(default=None, pattern=SESSION_ID_PATTERN),
) -> dict:
    return {"follow_ups": await run_in_threadpool(service.list_follow_ups, status, kind, session_id)}


@router.post("/api/follow-ups", status_code=201)
def post_follow_up(body: FlagSessionBody, request: Request) -> dict:
    _local_only(request)
    return service.flag_session(body.session_id, body.kind, body.note, body.title)


@router.post("/api/follow-ups/draft")
def post_follow_up_draft(body: DraftBody, request: Request) -> dict:
    _local_only(request)
    return issue_service.draft(body.note, body.session_id, message_index=body.message_index)


@router.get("/api/follow-ups/{follow_up_id}")
async def get_follow_up(follow_up_id: int) -> dict:
    return {"follow_up": await run_in_threadpool(service.get_follow_up, follow_up_id)}


@router.get("/api/follow-ups/{follow_up_id}/trace")
async def get_follow_up_trace(follow_up_id: int) -> dict:
    return await run_in_threadpool(service.trace, follow_up_id)


@router.post("/api/follow-ups/{follow_up_id}/link")
def post_follow_up_link(follow_up_id: int, body: LinkBody, request: Request) -> dict:
    _local_only(request)
    return service.link(follow_up_id, body.session_id)


@router.post("/api/follow-ups/{follow_up_id}/done")
def post_follow_up_done(follow_up_id: int, request: Request) -> dict:
    _local_only(request)
    return service.mark_done(follow_up_id)


@router.post("/api/follow-ups/{follow_up_id}/reopen")
def post_follow_up_reopen(follow_up_id: int, request: Request) -> dict:
    _local_only(request)
    return service.reopen(follow_up_id)


@router.post("/api/follow-ups/{follow_up_id}/undo")
def post_follow_up_undo(follow_up_id: int, body: ActionBody, request: Request) -> dict:
    _local_only(request)
    return service.undo(follow_up_id, body.action_id)


@router.post("/api/follow-ups/{follow_up_id}/restore")
def post_follow_up_restore(follow_up_id: int, body: ActionBody, request: Request) -> dict:
    _local_only(request)
    return service.restore(follow_up_id, body.action_id)


@router.post("/api/follow-ups/{follow_up_id}/github-issue")
async def post_follow_up_github_issue(follow_up_id: int, body: GithubIssueBody, request: Request) -> dict:
    _local_only(request)
    follow_up = await run_in_threadpool(issue_service.write_issue, follow_up_id, body.target_id, body.title, body.body)
    return {"follow_up": follow_up}
