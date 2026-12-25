"""Checkpoint flags: mark a row of a session's checkpoint history as Fix later or Bookmark.

Every write here is for this PC only: the routes check locality. The text a flag keeps is read by the
server (from the checkpoint row, or the transcript's first prompt for the Started row), never taken from
the request."""

from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from typing import Any, Optional, Sequence

from app.domain import follow_up_trace
from app.repositories import checkpoint_flag_store as flags, session_log_store as store
from app.services import checkpoint_service, follow_up_service, issue_service, linked_issue_service
from app.services.errors import Conflict, InvalidInput, NotFound

EXCERPT_CHARS = 280  # what a flag keeps of a row, so the evidence still reads once the session is gone


def _stamp() -> str:
    return datetime.now(timezone.utc).isoformat()


def _flag_view(
    flag: dict[str, Any], follow_up: dict[str, Any], issues: list[dict[str, Any]]
) -> dict[str, Any]:
    return {
        "id": flag["id"], "session_id": flag["session_id"], "checkpoint_id": flag["checkpoint_id"],
        "row_kind": flags.row_kind(flag), "row_at": flag["row_at"], "excerpt": flag["excerpt"],
        "flagged_at": flag["created_at"],
        # A flag of an older issue with several flags keeps a note of its own; any other note is the follow-up's.
        "note": flag["note"] or follow_up["note"],
        "follow_up_id": follow_up["id"], "follow_up_title": follow_up["title"],
        "follow_up_kind": follow_up["kind"], "follow_up_status": follow_up["status"],
        "issues": issues,
    }


def _view_all(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    follow_ups = {
        follow_up_id: store.get_follow_up(follow_up_id) for follow_up_id in {row["follow_up_id"] for row in rows}
    }
    issues = follow_up_service.issues_of(list(follow_ups))
    return [_flag_view(row, follow_ups[row["follow_up_id"]], issues[row["follow_up_id"]]) for row in rows]


def _require_flag(flag_id: int) -> dict[str, Any]:
    flag = flags.get_flag(flag_id)
    if flag is None:
        raise NotFound(f"Unknown flag {flag_id}")
    return flag


def list_flags(session_id: str) -> list[dict[str, Any]]:
    """The session's checkpoint flags, each with its follow-up's number, title, kind and status."""
    return _view_all(flags.list_flags(session_id))


def new_flag_of(session_id: str, checkpoint_id: Optional[int]) -> flags.NewCheckpointFlag:
    """The flag a row would get, with the text read from the server's own records."""
    row_at, text = checkpoint_service.read_row(session_id, checkpoint_id)
    return flags.NewCheckpointFlag(session_id, checkpoint_id, row_at, text[:EXCERPT_CHARS])


def flag_row(
    session_id: str, checkpoint_id: Optional[int], started: bool, kind: str, note: str = "",
    github_issue: Optional[dict[str, str]] = None, issue_links: Sequence[str] = (),
) -> dict[str, Any]:
    """Flag a checkpoint (or a note the session wrote), or the Started row, as Fix later or Bookmark, with an
    optional note. The issues of `issue_links` are saved with it. With `github_issue` (a Fix later only) the GitHub
    issue is asked for once the flag is saved.

    Returns `{"flag", "follow_up", "github"}`."""
    if started == (checkpoint_id is not None):
        raise InvalidInput("Flag either a checkpoint or the Started row")
    if kind not in follow_up_service.FLAG_KINDS:
        raise InvalidInput(f"kind must be one of {', '.join(follow_up_service.FLAG_KINDS)}")
    issue_service.require_issue_allowed(kind, github_issue)
    issues = linked_issue_service.refs_for_flag(issue_links)
    note = note.strip()
    new_flag = new_flag_of(session_id, checkpoint_id)
    if flags.get_for_row(session_id, checkpoint_id) is not None:
        raise Conflict("This row is already flagged")
    session_title, project = follow_up_service.session_facts_for_flag(session_id)
    title = issue_service.title_of(github_issue) or follow_up_trace.title_from(note, new_flag.excerpt, session_title)
    new_follow_up = store.NewFollowUp(kind, title, note=note, project=project, issues=issues)
    try:
        follow_up, saved = flags.create_flag(new_flag, new_follow_up, _stamp(), session_title)
    except sqlite3.IntegrityError as err:
        raise Conflict("This row is already flagged") from err
    github = issue_service.ask_github(follow_up["id"], github_issue)
    return {
        "flag": _view_all([saved])[0], "follow_up": follow_up_service.get_follow_up(follow_up["id"]),
        "github": github,
    }


def edit_note(flag_id: int, note: str) -> dict[str, Any]:
    _require_flag(flag_id)
    return _view_all([flags.set_note(flag_id, note.strip(), _stamp())])[0]
