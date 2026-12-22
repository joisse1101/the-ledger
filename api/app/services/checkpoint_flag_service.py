"""Checkpoint flags: mark a row of a session's checkpoint history, tag it to an issue, raise an issue from it.

Every write here is for this PC only: the routes check locality. The text a flag keeps is read by the
server (from the checkpoint row, or the transcript's first prompt for the Started row), never taken from
the request."""

from __future__ import annotations

import logging
import sqlite3
from datetime import datetime, timezone
from typing import Any, Optional

from app.core.log_context import log_event
from app.repositories import checkpoint_flag_store as flags, claude_transcripts, session_log_store as store
from app.services import session_log_service
from app.services.errors import Conflict, InvalidInput, NotFound

logger = logging.getLogger(__name__)

NOTE_MAX = 140
EXCERPT_CHARS = 280  # what a flag keeps of a row, so the evidence still reads once the session is gone


def _stamp() -> str:
    return datetime.now(timezone.utc).isoformat()


def _issue_facts(rows: list[dict[str, Any]]) -> dict[int, dict[str, Any]]:
    facts = {}
    for issue_id in {row["issue_id"] for row in rows if row["issue_id"] is not None}:
        issue = store.get_issue(issue_id)
        if issue is not None:
            facts[issue_id] = {"title": issue["title"], "status": issue["status"]}
    return facts


def _flag_view(flag: dict[str, Any], issue: Optional[dict[str, Any]]) -> dict[str, Any]:
    return {
        "id": flag["id"], "session_id": flag["session_id"], "checkpoint_id": flag["checkpoint_id"],
        "row_kind": flags.row_kind(flag), "row_at": flag["row_at"], "excerpt": flag["excerpt"], "note": flag["note"],
        "evidence_note": flag["evidence_note"], "flagged_at": flag["created_at"],
        "issue_id": flag["issue_id"],
        "issue_title": issue["title"] if issue else None,
        "issue_status": issue["status"] if issue else None,
    }


def _view_all(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    facts = _issue_facts(rows)
    return [_flag_view(row, facts.get(row["issue_id"])) for row in rows]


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
    """The session's checkpoint flags, each with its issue chip data (issue id, title, status)."""
    return _view_all(flags.list_flags(session_id))


def _row_to_flag(session_id: str, checkpoint_id: Optional[int], note: str) -> flags.NewCheckpointFlag:
    if checkpoint_id is None:
        transcripts = claude_transcripts.load_transcripts([session_id])
        if not transcripts:
            raise NotFound(f"Unknown session {session_id}")
        transcript = transcripts[0]
        started = transcript.started_at.isoformat() if transcript.started_at else None
        return flags.NewCheckpointFlag(
            session_id, None, started, transcript.first_prompt[:EXCERPT_CHARS], note
        )
    checkpoint = store.get_checkpoint(session_id, checkpoint_id)
    if checkpoint is None:
        raise NotFound(f"Unknown checkpoint {checkpoint_id}")
    text = checkpoint["summary"]
    if checkpoint["state"] != "ok" or not text:
        raise InvalidInput("Only a checkpoint with a summary can be flagged")
    return flags.NewCheckpointFlag(
        session_id, checkpoint_id, checkpoint["created_at"], text[:EXCERPT_CHARS], note
    )


def flag_row(session_id: str, checkpoint_id: Optional[int], started: bool, note: str = "") -> dict[str, Any]:
    """Flag a checkpoint (or a note the session wrote), or the Started row, with an optional note."""
    if started == (checkpoint_id is not None):
        raise InvalidInput("Flag either a checkpoint or the Started row")
    note = _clean_note(note)
    new_flag = _row_to_flag(session_id, checkpoint_id, note)
    if flags.get_for_row(session_id, checkpoint_id) is not None:
        raise Conflict("This row is already flagged")
    try:
        saved = flags.create_flag(new_flag, _stamp())
    except sqlite3.IntegrityError as err:
        raise Conflict("This row is already flagged") from err
    return _view_all([saved])[0]


def edit_note(flag_id: int, note: str) -> dict[str, Any]:
    _require_flag(flag_id)
    return _view_all([flags.set_note(flag_id, _clean_note(note), _stamp())])[0]


def remove_flag(flag_id: int) -> None:
    """Remove a flag, and with it its evidence. Its issue, if any, stays."""
    _require_flag(flag_id)
    flags.delete_flag(flag_id)


def tag_to_issue(flag_id: int, issue_id: int, evidence_note: Optional[str]) -> dict[str, Any]:
    """Make the flag evidence for an existing issue (a Resolved one too), or move it to another issue.
    The evidence note starts as the flag's own note when none is given."""
    flag = _require_flag(flag_id)
    if store.get_issue(issue_id) is None:
        raise NotFound(f"Unknown issue {issue_id}")
    note = flag["note"] if evidence_note is None else evidence_note.strip()
    return _view_all([flags.set_issue(flag_id, issue_id, note, _stamp())])[0]


def untag(flag_id: int) -> dict[str, Any]:
    """Take the flag out of its issue; the flag stays."""
    _require_flag(flag_id)
    return _view_all([flags.clear_issue(flag_id, _stamp())])[0]


def raise_issue(flag_id: int, title: str) -> dict[str, Any]:
    """Open a new issue from the flag (no `gh` call) and make the flag its first evidence.

    Returns `{"flag", "issue"}`."""
    flag = _require_flag(flag_id)
    title = title.strip()
    if not title:
        raise InvalidInput("An issue needs a title")
    issue, saved = flags.raise_issue(flag_id, title, flag["excerpt"], _stamp())
    log_event(logger, logging.INFO, "checkpoint_flag.issue_raised", "An issue was raised from a checkpoint flag",
              issue=issue["id"], flag=flag_id)
    return {"flag": _view_all([saved])[0], "issue": session_log_service.get_issue(issue["id"])}
