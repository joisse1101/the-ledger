"""Checkpoint flags: mark a row of a session's checkpoint history as Fix later or Bookmark.

Every write here is for this PC only: the routes check locality. The text a flag keeps is read by the
server (from the checkpoint row, or the transcript's first prompt for the Started row), never taken from
the request."""

from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from typing import Any, Optional

from app.domain import follow_up_trace
from app.repositories import checkpoint_flag_store as flags, claude_transcripts, session_log_store as store
from app.services import follow_up_service
from app.services.errors import Conflict, InvalidInput, NotFound

NOTE_MAX = 140
EXCERPT_CHARS = 280  # what a flag keeps of a row, so the evidence still reads once the session is gone


def _stamp() -> str:
    return datetime.now(timezone.utc).isoformat()


def _flag_view(flag: dict[str, Any], follow_up: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": flag["id"], "session_id": flag["session_id"], "checkpoint_id": flag["checkpoint_id"],
        "row_kind": flags.row_kind(flag), "row_at": flag["row_at"], "excerpt": flag["excerpt"],
        "flagged_at": flag["created_at"],
        # A flag of an older issue with several flags keeps a note of its own; any other note is the follow-up's.
        "note": flag["note"] or follow_up["note"],
        "follow_up_id": follow_up["id"], "follow_up_title": follow_up["title"],
        "follow_up_kind": follow_up["kind"], "follow_up_status": follow_up["status"],
        "issue_url": follow_up["issue_url"],
    }


def _view_all(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    follow_ups = {
        follow_up_id: store.get_follow_up(follow_up_id) for follow_up_id in {row["follow_up_id"] for row in rows}
    }
    return [_flag_view(row, follow_ups[row["follow_up_id"]]) for row in rows]


def _clean_note(note: str) -> str:
    note = note.strip()
    if len(note) > NOTE_MAX:
        raise InvalidInput(f"A note is at most {NOTE_MAX} characters")
    return note


def _require_flag(flag_id: int) -> dict[str, Any]:
    flag = flags.get_flag(flag_id)
    if flag is None:
        raise NotFound(f"Unknown flag {flag_id}")
    return flag


def list_flags(session_id: str) -> list[dict[str, Any]]:
    """The session's checkpoint flags, each with its follow-up's number, title, kind and status."""
    return _view_all(flags.list_flags(session_id))


def _row_to_flag(session_id: str, checkpoint_id: Optional[int]) -> flags.NewCheckpointFlag:
    if checkpoint_id is None:
        transcripts = claude_transcripts.load_transcripts([session_id])
        if not transcripts:
            raise NotFound(f"Unknown session {session_id}")
        transcript = transcripts[0]
        started = transcript.started_at.isoformat() if transcript.started_at else None
        return flags.NewCheckpointFlag(session_id, None, started, transcript.first_prompt[:EXCERPT_CHARS])
    checkpoint = store.get_checkpoint(session_id, checkpoint_id)
    if checkpoint is None:
        raise NotFound(f"Unknown checkpoint {checkpoint_id}")
    text = checkpoint["summary"]
    if checkpoint["state"] != "ok" or not text:
        raise InvalidInput("Only a checkpoint with a summary can be flagged")
    return flags.NewCheckpointFlag(session_id, checkpoint_id, checkpoint["created_at"], text[:EXCERPT_CHARS])


def flag_row(
    session_id: str, checkpoint_id: Optional[int], started: bool, note: str = "",
    kind: str = follow_up_trace.FIX_LATER,
) -> dict[str, Any]:
    """Flag a checkpoint (or a note the session wrote), or the Started row, as Fix later or Bookmark, with an
    optional note."""
    if started == (checkpoint_id is not None):
        raise InvalidInput("Flag either a checkpoint or the Started row")
    if kind not in follow_up_service.FLAG_KINDS:
        raise InvalidInput(f"kind must be one of {', '.join(follow_up_service.FLAG_KINDS)}")
    note = _clean_note(note)
    new_flag = _row_to_flag(session_id, checkpoint_id)
    if flags.get_for_row(session_id, checkpoint_id) is not None:
        raise Conflict("This row is already flagged")
    session_title, project = follow_up_service.session_facts_for_flag(session_id)
    title = follow_up_trace.title_from(note, new_flag.excerpt, session_title)
    new_follow_up = store.NewFollowUp(kind, title, note=note, project=project)
    try:
        _, saved = flags.create_flag(new_flag, new_follow_up, _stamp(), session_title)
    except sqlite3.IntegrityError as err:
        raise Conflict("This row is already flagged") from err
    return _view_all([saved])[0]


def edit_note(flag_id: int, note: str) -> dict[str, Any]:
    _require_flag(flag_id)
    return _view_all([flags.set_note(flag_id, _clean_note(note), _stamp())])[0]
