"""Manual notes and their reminders. Writes are for this PC only; reads follow the normal access rules."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Query, Request

from app.core.security import is_local
from app.schemas.follow_ups import NoteFlagBody
from app.schemas.session_log import NoteBody, NoteUpdateBody, SnoozeBody
from app.services import note_service as service

router = APIRouter()


def _local_only(request: Request) -> None:
    # A valid token widens what a remote device can read, but never lets it change a note.
    if not is_local(request):
        raise HTTPException(status_code=403, detail="this change requires a local request")


@router.post("/api/notes", status_code=201)
def post_note(body: NoteBody, request: Request) -> dict:
    _local_only(request)
    return {"note": service.create_note(
        body.kind, body.text, body.session_id, body.next_action, body.remind_on
    )}


@router.get("/api/notes/due")
def get_due_notes() -> dict:
    return {"notes": service.list_due()}


@router.get("/api/notes")
def get_notes(
    session_id: Optional[str] = Query(default=None, pattern=r"^[A-Za-z0-9-]{1,64}$"),
    follow_up_id: Optional[int] = Query(default=None, ge=1),
) -> dict:
    return {"notes": service.list_notes(session_id, follow_up_id)}


@router.patch("/api/notes/{note_id}")
def patch_note(note_id: int, body: NoteUpdateBody, request: Request) -> dict:
    _local_only(request)
    changes = {name: getattr(body, name) for name in body.model_fields_set}
    return {"note": service.update_note(note_id, changes)}


@router.delete("/api/notes/{note_id}")
def delete_note(note_id: int, request: Request) -> dict:
    _local_only(request)
    service.undo(note_id)
    return {"deleted": note_id}


@router.post("/api/notes/{note_id}/flag", status_code=201)
def post_note_flag(note_id: int, body: NoteFlagBody, request: Request) -> dict:
    _local_only(request)
    return service.flag_note(note_id, body.kind, body.note, issue_links=body.issue_links)


@router.post("/api/notes/{note_id}/done")
def post_note_done(note_id: int, request: Request) -> dict:
    _local_only(request)
    return {"note": service.mark_done(note_id)}


@router.post("/api/notes/{note_id}/snooze")
def post_note_snooze(note_id: int, body: SnoozeBody, request: Request) -> dict:
    _local_only(request)
    return {"note": service.snooze(note_id, body.until)}
