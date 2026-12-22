"""The Timeline and the session log: checkpoints, handovers and flagged issues."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from app.core.security import is_local
from app.schemas.common import SessionId
from app.schemas.session_log import CheckpointBody, ConfirmedBody, SummariseMissingBody, HandoverBody, ReportRangeBody, IssueBody, IssueDraftBody, IssueLinkBody, IssueUpdateBody, IssueWriteBody
from app.services.errors import EstimateFailed
from app.services import (
    claude_actions_service, issue_service, issue_trace_service, outcome_service,
    progress_report_service, report_summary_service,
    session_log_service as service,
)

router = APIRouter()


def _local_only(request: Request) -> None:
    # A valid token widens what a remote device can read, but never lets it change the log.
    if not is_local(request):
        raise HTTPException(status_code=403, detail="this change requires a local request")


PC_ONLY = "Only on the PC the Ledger runs on."


def _pc_only(request: Request) -> None:
    """The estimate and run routes of a Claude action answer only a request from this machine."""
    if not is_local(request):
        raise HTTPException(status_code=403, detail=PC_ONLY)


def _estimate_failed(err: EstimateFailed) -> JSONResponse:
    return JSONResponse({"error": "estimate_failed", "message": str(err)}, status_code=500)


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
    report = await run_in_threadpool(
        progress_report_service.get_report, range, months, project, include_ongoing, group_by, status, flagged_only
    )
    # Added here, not in `get_report`, so the MCP tool that shares it gets neither and starts nothing.
    report["missing_notes"] = await run_in_threadpool(
        report_summary_service.missing_notes, range, months, project, flagged_only
    )
    report["run"] = report_summary_service.batch_state()
    return report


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


@router.post("/api/sessions/{session_id}/checkpoints/estimate")
async def post_checkpoint_estimate(session_id: SessionId, request: Request):
    _pc_only(request)
    try:
        return await run_in_threadpool(claude_actions_service.estimate, "summarise", session_id)
    except EstimateFailed as err:
        return _estimate_failed(err)


@router.post("/api/sessions/{session_id}/handover/estimate")
async def post_handover_estimate(session_id: SessionId, request: Request):
    _pc_only(request)
    try:
        return await run_in_threadpool(claude_actions_service.estimate, "handover", session_id)
    except EstimateFailed as err:
        return _estimate_failed(err)


@router.post("/api/progress-report/summarise-missing/estimate")
async def post_summarise_missing_estimate(body: ReportRangeBody, request: Request):
    _pc_only(request)
    try:
        return await run_in_threadpool(
            report_summary_service.estimate, body.range, body.months, body.project, body.flagged_only, body.session_ids
        )
    except EstimateFailed as err:
        return _estimate_failed(err)


@router.post("/api/sessions/{session_id}/checkpoints/summarise", status_code=202)
async def post_checkpoint_summarise(session_id: SessionId, body: ConfirmedBody, request: Request) -> dict:
    _pc_only(request)
    return {"run": await run_in_threadpool(claude_actions_service.start, "summarise", session_id)}


@router.get("/api/sessions/{session_id}/handover")
def get_handover(session_id: SessionId, file: str = "") -> dict:
    """The latest handover; `file` asks for the one saved under that file name (a Handover evidence item)."""
    return service.get_handover(session_id, file)


@router.post("/api/sessions/{session_id}/handover")
def post_handover(session_id: SessionId, body: HandoverBody, request: Request) -> dict:
    _local_only(request)
    return service.save_handover(session_id, body.text, body.pointer)


@router.post("/api/sessions/{session_id}/handover/issue")
def post_handover_issue(session_id: SessionId, request: Request) -> dict:
    """Create the issue of the latest handover (the Retry after "the issue could not be created"). No Claude call."""
    _local_only(request)
    return {"issue": issue_trace_service.retry_issue(session_id)}


@router.post("/api/sessions/{session_id}/handover/write", status_code=202)
async def post_handover_write(session_id: SessionId, body: ConfirmedBody, request: Request) -> dict:
    _pc_only(request)
    return {"run": await run_in_threadpool(claude_actions_service.start, "handover", session_id)}


@router.post("/api/progress-report/summarise-missing", status_code=202)
async def post_summarise_missing(body: SummariseMissingBody, request: Request) -> dict:
    _pc_only(request)
    run = await run_in_threadpool(
        report_summary_service.start_batch, body.range, body.months, body.project, body.flagged_only, body.session_ids
    )
    return {"run": run}


@router.get("/api/progress-report/summarise-missing")
def get_summarise_missing() -> dict:
    """The batch run's state, for polling while it works: `{run}`, `run` null when none has started."""
    return {"run": report_summary_service.batch_state()}


@router.get("/api/issues")
async def get_issues(status: Optional[str] = None, session_id: Optional[str] = None) -> dict:
    return {"issues": await run_in_threadpool(service.list_issues, status, session_id)}


@router.post("/api/issues/draft")
def post_issue_draft(body: IssueDraftBody, request: Request) -> dict:
    _local_only(request)
    return issue_service.draft(body.note, body.session_id, message_index=body.message_index)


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
    return issue_trace_service.link_by_hand(issue_id, body.session_id, body.role)


@router.delete("/api/issues/{issue_id}/events/{event_id}")
def delete_issue_event(issue_id: int, event_id: int, request: Request) -> dict:
    """Remove a link made by hand from a handover issue's trace."""
    _local_only(request)
    return issue_trace_service.remove_link(issue_id, event_id)


@router.post("/api/issues/{issue_id}/reopen")
def post_issue_reopen(issue_id: int, request: Request) -> dict:
    _local_only(request)
    return service.reopen_issue(issue_id)


@router.get("/api/issues/{issue_id}/trace")
async def get_issue_trace(issue_id: int) -> dict:
    return await run_in_threadpool(issue_trace_service.trace, issue_id)


@router.post("/api/issues/{issue_id}/write")
async def post_issue_write(issue_id: int, body: IssueWriteBody, request: Request) -> dict:
    _local_only(request)
    return await run_in_threadpool(issue_service.write_issue, issue_id, body.target_id, body.title, body.body)
