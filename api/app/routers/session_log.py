"""The Timeline and the session log: checkpoints, handovers and flagged issues."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Query, Request
from starlette.concurrency import run_in_threadpool

from app.core.security import is_local
from app.schemas.common import SessionId
from app.schemas.session_log import ResumeFromHandoverBody, CheckpointBody, HandoverBody, IssueBody, IssueDraftBody, IssueLinkBody, IssueStartBody, IssueUpdateBody, IssueWriteBody
from app.services import (
    checkpoint_service, handover_service, issue_service, outcome_service, progress_report_service,
    session_log_service as service, terminal_service,
)

router = APIRouter()


def _local_only(request: Request) -> None:
    # A valid token widens what a remote device can read, but never lets it change the log.
    if not is_local(request):
        raise HTTPException(status_code=403, detail="this change requires a local request")


@router.get("/api/timeline")
async def get_timeline(
    range: Optional[str] = None,
    months: list[str] = Query(default=[]),
    project: list[str] = Query(default=[]),
    status: str = "all",
    flagged_only: bool = False,
) -> dict:
    return await run_in_threadpool(service.get_timeline, range, months, project, status, flagged_only)


@router.get("/api/progress-report")
async def get_progress_report(
    range: Optional[str] = None,
    months: list[str] = Query(default=[]),
    project: list[str] = Query(default=[]),
    status: str = "all",
    flagged_only: bool = False,
    include_ongoing: bool = False,
    group_by: str = "project",
) -> dict:
    return await run_in_threadpool(
        progress_report_service.get_report, range, months, project, include_ongoing, group_by, status, flagged_only
    )


@router.get("/api/sessions/{session_id}/outcome")
async def get_outcome(session_id: SessionId) -> dict:
    return {"outcome": await run_in_threadpool(outcome_service.session_outcome, session_id)}


@router.get("/api/sessions/{session_id}/checkpoints")
def get_checkpoints(session_id: SessionId) -> dict:
    return {"checkpoints": service.list_checkpoints(session_id)}


@router.post("/api/sessions/{session_id}/checkpoints")
def post_checkpoint(session_id: SessionId, body: CheckpointBody, request: Request) -> dict:
    _local_only(request)
    return service.add_checkpoint(
        session_id, body.summary, body.source, body.state, body.through_line, body.error
    )


@router.post("/api/sessions/{session_id}/checkpoints/retry")
async def post_checkpoint_retry(session_id: SessionId, request: Request) -> dict:
    _local_only(request)
    return await run_in_threadpool(checkpoint_service.retry, session_id)


@router.get("/api/sessions/{session_id}/handover")
def get_handover(session_id: SessionId) -> dict:
    return service.get_handover(session_id)


@router.post("/api/sessions/{session_id}/handover")
def post_handover(session_id: SessionId, body: HandoverBody, request: Request) -> dict:
    _local_only(request)
    return service.save_handover(session_id, body.text, body.pointer)


@router.post("/api/sessions/{session_id}/handover/retry")
async def post_handover_retry(session_id: SessionId, request: Request) -> dict:
    _local_only(request)
    return await run_in_threadpool(handover_service.retry, session_id)


@router.post("/api/sessions/{session_id}/resume-from-handover")
async def post_resume_from_handover(session_id: SessionId, body: ResumeFromHandoverBody, request: Request) -> dict:
    # A terminal on the PC is only the PC's to start: a valid token never authorizes it.
    _local_only(request)
    return await terminal_service.resume_from_handover(session_id, terminal_service.LOCAL_BOUND, body.cols, body.rows)


@router.get("/api/issues")
async def get_issues(status: Optional[str] = None, session_id: Optional[str] = None) -> dict:
    await issue_service.link_started_sessions()
    return {"issues": await run_in_threadpool(service.list_issues, status, session_id)}


@router.post("/api/issues/draft")
def post_issue_draft(body: IssueDraftBody, request: Request) -> dict:
    _local_only(request)
    return issue_service.draft(body.note, body.session_id)


@router.post("/api/issues")
def post_issue(body: IssueBody, request: Request) -> dict:
    _local_only(request)
    return service.create_issue(
        body.kind, body.title, body.description, body.repo, body.session_id, body.issue_url
    )


@router.patch("/api/issues/{issue_id}")
def patch_issue(issue_id: int, body: IssueUpdateBody, request: Request) -> dict:
    _local_only(request)
    return service.update_issue(issue_id, body.status, body.issue_url)


@router.post("/api/issues/{issue_id}/sessions")
def post_issue_session(issue_id: int, body: IssueLinkBody, request: Request) -> dict:
    _local_only(request)
    return service.link_session(issue_id, body.session_id, body.role)


@router.post("/api/issues/{issue_id}/start-session")
async def post_issue_start_session(issue_id: int, body: IssueStartBody, request: Request) -> dict:
    # A terminal on the PC is only the PC's to start: a valid token never authorizes it.
    _local_only(request)
    new_worktree = body.new_worktree.to_request() if body.new_worktree else None
    return await issue_service.start_session(issue_id, body.target_id, body.prompt, new_worktree, body.cols, body.rows)


@router.post("/api/issues/{issue_id}/write")
async def post_issue_write(issue_id: int, body: IssueWriteBody, request: Request) -> dict:
    _local_only(request)
    return await run_in_threadpool(issue_service.write_issue, issue_id, body.target_id, body.title, body.body)
