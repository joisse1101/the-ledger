"""Manual notes (Log, Issue, Thought) and their reminders.

Every write here is for this PC only: the routes check locality. A note is never summarised or changed
by the Ledger. A reminder day is stored as 08:00 local time of that day, converted to UTC."""

from __future__ import annotations

import logging
import sqlite3
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Optional

from app.core.log_context import log_event
from app.repositories import note_store as notes, session_log_store as store
from app.services import session_log_service
from app.services.errors import Conflict, InvalidInput, NotFound

logger = logging.getLogger(__name__)

NOTE_KINDS = ("log", "issue", "thought")
SNOOZE_UNTIL = ("hour", "tomorrow")
REMIND_HOUR = time(8, 0)
TITLE_CHARS = 80  # an Issue note's title is the first line of its text, cut here


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _eight_local(day: date) -> datetime:
    """08:00 on `day` in this machine's local time, as a UTC time."""
    return datetime.combine(day, REMIND_HOUR).astimezone(timezone.utc)


def _local_today(now: datetime) -> date:
    return now.astimezone().date()


def _title_of(text: str) -> str:
    first_line = text.strip().splitlines()[0].strip()
    return first_line[:TITLE_CHARS]


def create_note(
    kind: str, text: str, session_id: Optional[str] = None, issue_id: Optional[int] = None,
    repo: str = "", next_action: str = "", remind_on: Optional[date] = None, now: Optional[datetime] = None,
) -> dict[str, Any]:
    """Save a note. An Issue note needs a repo and makes its own Open issue in the same transaction."""
    now = now or _now()
    if kind not in NOTE_KINDS:
        raise InvalidInput(f"kind must be one of {', '.join(NOTE_KINDS)}")
    text = text.strip()
    if not text:
        raise InvalidInput("A note needs text")
    if remind_on is not None and remind_on < _local_today(now):
        raise InvalidInput("Pick today or a later day.")
    if kind == "issue":
        if issue_id is not None:
            raise InvalidInput("An Issue note makes its own issue")
        if not repo.strip():
            raise InvalidInput("Choose a repo. A note of type Issue needs one.")
    if session_id is not None:
        session_log_service.require_session(session_id)
    if issue_id is not None and store.get_issue(issue_id) is None:
        raise NotFound(f"Unknown issue {issue_id}")
    new_issue = (
        notes.NewNoteIssue(_title_of(text), text, repo.strip()) if kind == "issue" else None
    )
    remind_at = _eight_local(remind_on).isoformat() if remind_on is not None else None
    try:
        saved = notes.create_note(
            notes.NewNote(kind, text, session_id, issue_id, next_action.strip(), remind_at), now.isoformat(), new_issue
        )
    except sqlite3.IntegrityError as err:
        raise InvalidInput("The note could not be saved") from err
    log_event(logger, logging.INFO, "note.created", "A note was saved", note=saved["id"], kind=kind)
    return saved


def update_note(note_id: int, changes: dict[str, Any], now: Optional[datetime] = None) -> dict[str, Any]:
    """Edit what Add details can change: `text`, `session_id`, `issue_id`, `next_action`, `remind_on` (only the keys
    given). The same rules as a new note; the type never changes, and an Issue note keeps the issue it made."""
    now = now or _now()
    note = _require_note(note_id)
    if note["kind"] == "issue" and "issue_id" in changes:
        raise InvalidInput("An Issue note makes its own issue")
    columns: dict[str, Any] = {}
    if "text" in changes:
        text = (changes["text"] or "").strip()
        if not text:
            raise InvalidInput("A note needs text")
        columns["text"] = text
    if changes.get("session_id") is not None:
        session_log_service.require_session(changes["session_id"])
    if changes.get("issue_id") is not None and store.get_issue(changes["issue_id"]) is None:
        raise NotFound(f"Unknown issue {changes['issue_id']}")
    for name in ("session_id", "issue_id"):
        if name in changes:
            columns[name] = changes[name]
    if "next_action" in changes:
        columns["next_action"] = (changes["next_action"] or "").strip()
    if "remind_on" in changes:
        day = changes["remind_on"]
        if day is not None and day < _local_today(now):
            raise InvalidInput("Pick today or a later day.")
        columns["remind_at"] = _eight_local(day).isoformat() if day is not None else None
    try:
        return notes.update_note(note_id, columns, now.isoformat())
    except sqlite3.IntegrityError as err:
        raise InvalidInput("The note could not be saved") from err


def _require_note(note_id: int) -> dict[str, Any]:
    note = notes.get_note(note_id)
    if note is None:
        raise NotFound(f"Unknown note {note_id}")
    return note


def undo(note_id: int) -> None:
    """Remove a just-saved note; an Issue note takes its unreferenced issue with it."""
    if not notes.delete_note(note_id):
        raise NotFound(f"Unknown note {note_id}")


def list_notes(session_id: Optional[str] = None, issue_id: Optional[int] = None) -> list[dict[str, Any]]:
    return notes.list_notes(session_id, issue_id)


def list_due(now: Optional[datetime] = None) -> list[dict[str, Any]]:
    return notes.list_due((now or _now()).isoformat())


def mark_done(note_id: int, now: Optional[datetime] = None) -> dict[str, Any]:
    _require_note(note_id)
    return notes.mark_done(note_id, (now or _now()).isoformat())


def snooze(note_id: int, until: str, now: Optional[datetime] = None) -> dict[str, Any]:
    """Move the reminder to one hour from now, or to 08:00 local tomorrow."""
    if until not in SNOOZE_UNTIL:
        raise InvalidInput(f"until must be one of {', '.join(SNOOZE_UNTIL)}")
    now = now or _now()
    note = _require_note(note_id)
    if note["done_at"] is not None:
        raise Conflict("This reminder is already done")
    due = now + timedelta(hours=1) if until == "hour" else _eight_local(_local_today(now) + timedelta(days=1))
    return notes.set_remind_at(note_id, due.isoformat(), now.isoformat())
