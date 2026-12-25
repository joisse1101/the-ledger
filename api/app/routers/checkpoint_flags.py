"""The flags on a session's checkpoint history rows."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from app.core.security import is_local
from app.schemas.common import SessionId
from app.schemas.session_log import CheckpointFlagBody, CheckpointFlagNoteBody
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
    github_issue = body.github_issue.model_dump() if body.github_issue is not None else None
    return service.flag_row(
        session_id, body.checkpoint_id, body.started, body.kind, body.note, github_issue, body.issue_links
    )


@router.patch("/api/checkpoint-flags/{flag_id}")
def patch_checkpoint_flag(flag_id: int, body: CheckpointFlagNoteBody, request: Request) -> dict:
    _local_only(request)
    return {"flag": service.edit_note(flag_id, body.note)}
