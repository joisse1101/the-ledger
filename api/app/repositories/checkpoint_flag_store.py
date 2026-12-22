"""Checkpoint flags in `history.db`: a mark on one row of a session's checkpoint history (the Started row,
a checkpoint or a note the session wrote), optionally evidence for an issue.

Plain SQL, dicts out. Rules (known rows, excerpt caps, note length) live in the service; the CHECKs and
unique indexes here are the backstop. A flag has no foreign key to its session or checkpoint, so it
outlives both.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from typing import Any, Optional

from app.repositories.db import connection


@dataclass(frozen=True)
class NewCheckpointFlag:
    session_id: str
    checkpoint_id: Optional[int]  # None for the Started row
    row_at: Optional[str]
    excerpt: str
    note: str = ""


def row_kind(flag: dict[str, Any]) -> str:
    """'started' for the Started row (no checkpoint id), else 'checkpoint' (a note the session wrote is one too)."""
    return "started" if flag["checkpoint_id"] is None else "checkpoint"


def _get(conn: sqlite3.Connection, flag_id: int) -> Optional[dict[str, Any]]:
    row = conn.execute("SELECT * FROM checkpoint_flags WHERE id = ?", (flag_id,)).fetchone()
    return dict(row) if row is not None else None


def create_flag(flag: NewCheckpointFlag, created_at: str) -> dict[str, Any]:
    """Save a flag. A second flag on a row, or a note over 140 characters, raises `sqlite3.IntegrityError`."""
    with connection.connect_history() as conn:
        cursor = conn.execute(
            "INSERT INTO checkpoint_flags (session_id, checkpoint_id, row_at, excerpt, note,"
            " created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (flag.session_id, flag.checkpoint_id, flag.row_at, flag.excerpt, flag.note,
             created_at, created_at),
        )
        return _get(conn, cursor.lastrowid)


def get_flag(flag_id: int) -> Optional[dict[str, Any]]:
    with connection.connect_history() as conn:
        return _get(conn, flag_id)


def get_for_row(session_id: str, checkpoint_id: Optional[int]) -> Optional[dict[str, Any]]:
    """The flag on a checkpoint, or on the Started row when `checkpoint_id` is None."""
    with connection.connect_history() as conn:
        if checkpoint_id is None:
            row = conn.execute(
                "SELECT * FROM checkpoint_flags WHERE session_id = ? AND checkpoint_id IS NULL", (session_id,)
            ).fetchone()
        else:
            row = conn.execute(
                "SELECT * FROM checkpoint_flags WHERE session_id = ? AND checkpoint_id = ?",
                (session_id, checkpoint_id),
            ).fetchone()
    return dict(row) if row is not None else None


def list_flags(session_id: str) -> list[dict[str, Any]]:
    """A session's checkpoint flags, oldest row first."""
    with connection.connect_history() as conn:
        rows = conn.execute(
            "SELECT * FROM checkpoint_flags WHERE session_id = ? ORDER BY row_at ASC, id ASC", (session_id,)
        ).fetchall()
    return [dict(row) for row in rows]


def list_by_issues(issue_ids: list[int]) -> dict[int, list[dict[str, Any]]]:
    """The flags that are evidence for each issue id, oldest tagged first."""
    if not issue_ids:
        return {}
    marks = ",".join("?" * len(issue_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT * FROM checkpoint_flags WHERE issue_id IN ({marks}) ORDER BY updated_at ASC, id ASC", issue_ids
        ).fetchall()
    evidence: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        evidence.setdefault(row["issue_id"], []).append(dict(row))
    return evidence


def delete_flag(flag_id: int) -> bool:
    """Remove a flag, and with it its evidence. False when there was none."""
    with connection.connect_history() as conn:
        return conn.execute("DELETE FROM checkpoint_flags WHERE id = ?", (flag_id,)).rowcount > 0


def set_note(flag_id: int, note: str, updated_at: str) -> Optional[dict[str, Any]]:
    with connection.connect_history() as conn:
        conn.execute("UPDATE checkpoint_flags SET note = ?, updated_at = ? WHERE id = ?", (note, updated_at, flag_id))
        return _get(conn, flag_id)


def set_issue(flag_id: int, issue_id: int, evidence_note: str, updated_at: str) -> Optional[dict[str, Any]]:
    """Tag a flag to an issue (or change its issue). An unknown issue id raises `sqlite3.IntegrityError`."""
    with connection.connect_history() as conn:
        conn.execute(
            "UPDATE checkpoint_flags SET issue_id = ?, evidence_note = ?, updated_at = ? WHERE id = ?",
            (issue_id, evidence_note, updated_at, flag_id),
        )
        return _get(conn, flag_id)


def clear_issue(flag_id: int, updated_at: str) -> Optional[dict[str, Any]]:
    """Untag a flag; its evidence note goes with the link."""
    with connection.connect_history() as conn:
        conn.execute(
            "UPDATE checkpoint_flags SET issue_id = NULL, evidence_note = '', updated_at = ? WHERE id = ?",
            (updated_at, flag_id),
        )
        return _get(conn, flag_id)


def raise_issue(flag_id: int, title: str, description: str, created_at: str) -> tuple[dict[str, Any], dict[str, Any]]:
    """Open a new issue from a flag: the issue, its `found` session link and the flag pointing at it, all or nothing.

    The flag's evidence note starts as its own note. Returns `(issue, flag)`, or raises `LookupError` when the
    flag does not exist (nothing is saved).
    """
    with connection.connect_history() as conn:
        flag = _get(conn, flag_id)
        if flag is None:
            raise LookupError(flag_id)
        cursor = conn.execute(
            "INSERT INTO flagged_issues (kind, title, description, repo, status, created_at, updated_at, issue_url)"
            " VALUES ('issue', ?, ?, '', 'open', ?, ?, '')",
            (title, description, created_at, created_at),
        )
        issue_id = cursor.lastrowid
        conn.execute(
            "INSERT OR IGNORE INTO issue_sessions (issue_id, session_id, role, linked_at) VALUES (?, ?, 'found', ?)",
            (issue_id, flag["session_id"], created_at),
        )
        conn.execute(
            "UPDATE checkpoint_flags SET issue_id = ?, evidence_note = note, updated_at = ? WHERE id = ?",
            (issue_id, created_at, flag_id),
        )
        issue_row = dict(conn.execute("SELECT * FROM flagged_issues WHERE id = ?", (issue_id,)).fetchone())
        return issue_row, _get(conn, flag_id)
