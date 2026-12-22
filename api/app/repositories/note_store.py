"""Manual notes in `history.db`: text the user wrote, optionally tied to a session or an issue, optionally with
a reminder. Plain SQL, dicts out.

Rules (known session or issue, reminder day, repo needed for an Issue note) live in the service; the CHECKs
here are the backstop. A note has no foreign key to its session, so it outlives it. Its `issue_id` is a real
key: for an Issue note it is the issue that note made.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from typing import Any, Optional

from app.repositories.db import connection


@dataclass(frozen=True)
class NewNote:
    kind: str
    text: str
    session_id: Optional[str] = None
    issue_id: Optional[int] = None
    next_action: str = ""
    remind_at: Optional[str] = None


@dataclass(frozen=True)
class NewNoteIssue:
    """The Open issue an Issue note makes."""

    title: str
    description: str
    repo: str


def _get(conn: sqlite3.Connection, note_id: int) -> Optional[dict[str, Any]]:
    row = conn.execute("SELECT * FROM notes WHERE id = ?", (note_id,)).fetchone()
    return dict(row) if row is not None else None


def create_note(note: NewNote, created_at: str, issue: Optional[NewNoteIssue] = None) -> dict[str, Any]:
    """Save a note. With `issue`, the Open issue (and its `found` session link, when the note has a session) is
    saved in the same transaction and the note points at it. A blank text raises `sqlite3.IntegrityError`."""
    with connection.connect_history() as conn:
        issue_id = note.issue_id
        if issue is not None:
            cursor = conn.execute(
                "INSERT INTO flagged_issues (kind, title, description, repo, status, created_at, updated_at, issue_url)"
                " VALUES ('issue', ?, ?, ?, 'open', ?, ?, '')",
                (issue.title, issue.description, issue.repo, created_at, created_at),
            )
            issue_id = cursor.lastrowid
            if note.session_id is not None:
                conn.execute(
                    "INSERT OR IGNORE INTO issue_sessions (issue_id, session_id, role, linked_at)"
                    " VALUES (?, ?, 'found', ?)",
                    (issue_id, note.session_id, created_at),
                )
        cursor = conn.execute(
            "INSERT INTO notes (kind, text, session_id, issue_id, next_action, remind_at, created_at, updated_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (note.kind, note.text, note.session_id, issue_id, note.next_action, note.remind_at, created_at, created_at),
        )
        return _get(conn, cursor.lastrowid)


def get_note(note_id: int) -> Optional[dict[str, Any]]:
    with connection.connect_history() as conn:
        return _get(conn, note_id)


def list_notes(session_id: Optional[str] = None, issue_id: Optional[int] = None) -> list[dict[str, Any]]:
    """Notes of one session and/or tagged to one issue (all when neither), oldest first."""
    clauses, params = [], []
    if session_id is not None:
        clauses.append("session_id = ?")
        params.append(session_id)
    if issue_id is not None:
        clauses.append("issue_id = ?")
        params.append(issue_id)
    where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
    with connection.connect_history() as conn:
        rows = conn.execute(f"SELECT * FROM notes{where} ORDER BY created_at ASC, id ASC", params).fetchall()
    return [dict(row) for row in rows]


def list_by_issues(issue_ids: list[int]) -> dict[int, list[dict[str, Any]]]:
    """The notes tagged to each issue id (the Issue note that made it included), oldest first."""
    if not issue_ids:
        return {}
    marks = ",".join("?" * len(issue_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT * FROM notes WHERE issue_id IN ({marks}) ORDER BY created_at ASC, id ASC", issue_ids
        ).fetchall()
    notes: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        notes.setdefault(row["issue_id"], []).append(dict(row))
    return notes


def list_due(now: str) -> list[dict[str, Any]]:
    """Notes whose reminder is due (`remind_at <= now`) and not Done, earliest reminder first."""
    with connection.connect_history() as conn:
        rows = conn.execute(
            "SELECT * FROM notes WHERE remind_at <= ? AND done_at IS NULL ORDER BY remind_at ASC, id ASC", (now,)
        ).fetchall()
    return [dict(row) for row in rows]


def mark_done(note_id: int, done_at: str) -> Optional[dict[str, Any]]:
    """Set Done once; a note already Done keeps its first time."""
    with connection.connect_history() as conn:
        conn.execute(
            "UPDATE notes SET done_at = ?, updated_at = ? WHERE id = ? AND done_at IS NULL",
            (done_at, done_at, note_id),
        )
        return _get(conn, note_id)


def set_remind_at(note_id: int, remind_at: str, updated_at: str) -> Optional[dict[str, Any]]:
    with connection.connect_history() as conn:
        conn.execute(
            "UPDATE notes SET remind_at = ?, updated_at = ? WHERE id = ?", (remind_at, updated_at, note_id)
        )
        return _get(conn, note_id)


_EDITABLE = ("text", "session_id", "issue_id", "next_action", "remind_at")


def update_note(note_id: int, changes: dict[str, Any], updated_at: str) -> Optional[dict[str, Any]]:
    """Set the given editable fields (any of `_EDITABLE`; a None clears one that may be empty) and `updated_at`.
    A blank text raises `sqlite3.IntegrityError`. None when no note."""
    columns = [name for name in changes if name in _EDITABLE]
    with connection.connect_history() as conn:
        if columns:
            marks = ", ".join(f"{name} = ?" for name in columns)
            conn.execute(
                f"UPDATE notes SET {marks}, updated_at = ? WHERE id = ?",
                [*(changes[name] for name in columns), updated_at, note_id],
            )
        return _get(conn, note_id)


def delete_note(note_id: int) -> bool:
    """Undo: remove a note. For an Issue note, the issue it made goes too when nothing else refers to it (no other
    note or flag, no session link beyond the `found` one, still Open and never written). False when no note."""
    with connection.connect_history() as conn:
        note = _get(conn, note_id)
        if note is None:
            return False
        conn.execute("DELETE FROM notes WHERE id = ?", (note_id,))
        if note["kind"] == "issue" and note["issue_id"] is not None and _is_unreferenced(conn, note["issue_id"]):
            conn.execute("DELETE FROM issue_sessions WHERE issue_id = ?", (note["issue_id"],))
            conn.execute("DELETE FROM flagged_issues WHERE id = ?", (note["issue_id"],))
        return True


def _is_unreferenced(conn: sqlite3.Connection, issue_id: int) -> bool:
    for table in ("notes", "message_flags", "checkpoint_flags"):
        if conn.execute(f"SELECT 1 FROM {table} WHERE issue_id = ? LIMIT 1", (issue_id,)).fetchone():
            return False
    if conn.execute("SELECT 1 FROM issue_sessions WHERE issue_id = ? AND role != 'found' LIMIT 1", (issue_id,)).fetchone():
        return False
    issue = conn.execute("SELECT status, issue_url FROM flagged_issues WHERE id = ?", (issue_id,)).fetchone()
    return issue is not None and issue["status"] == "open" and not issue["issue_url"]
