"""The flags on a session's checkpoint history rows, and tagging them to issues."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from app.core.security import is_local
from app.schemas.common import SessionId
from app.schemas.session_log import CheckpointFlagBody, CheckpointFlagNoteBody, FlagIssueBody, RaiseIssueBody
from app.services import checkpoint_flag_service as service

router = APIRouter()


def _local_only(request: Request) -> None:
    # A valid token widens what a remote device can read, but never lets it change a flag.
    if not is_local(request):
        raise HTTPException(status_code=403, detail="this change requires a local request")


@router.get("/api/sessions/{session_id}/checkpoint-flags")
def get_checkpoint_flags(session_id: SessionId) -> dict:
    return {"flags": service.list_flags(session_id)}


@router.post("/api/sessions/{session_id}/checkpoint-flags", status_code=201)
def post_checkpoint_flag(session_id: SessionId, body: CheckpointFlagBody, request: Request) -> dict:
    _local_only(request)
    return {"flag": service.flag_row(session_id, body.checkpoint_id, body.started, body.note)}


@router.patch("/api/checkpoint-flags/{flag_id}")
def patch_checkpoint_flag(flag_id: int, body: CheckpointFlagNoteBody, request: Request) -> dict:
    _local_only(request)
    return {"flag": service.edit_note(flag_id, body.note)}


@router.delete("/api/checkpoint-flags/{flag_id}")
def delete_checkpoint_flag(flag_id: int, request: Request) -> dict:
    _local_only(request)
    service.remove_flag(flag_id)
    return {"deleted": flag_id}


@router.put("/api/checkpoint-flags/{flag_id}/issue")
def put_checkpoint_flag_issue(flag_id: int, body: FlagIssueBody, request: Request) -> dict:
    _local_only(request)
    return {"flag": service.tag_to_issue(flag_id, body.issue_id, body.evidence_note)}


@router.delete("/api/checkpoint-flags/{flag_id}/issue")
def delete_checkpoint_flag_issue(flag_id: int, request: Request) -> dict:
    _local_only(request)
    return {"flag": service.untag(flag_id)}


@router.post("/api/checkpoint-flags/{flag_id}/raise-issue", status_code=201)
def post_checkpoint_flag_raise_issue(flag_id: int, body: RaiseIssueBody, request: Request) -> dict:
    _local_only(request)
    return service.raise_issue(flag_id, body.title)
