"""Message flags in `history.db`: a mark on one message of a session, optionally evidence for an issue.

Plain SQL, dicts out. Rules (known messages, excerpt caps, one flag per message) live in the service;
the unique constraints here are the backstop. A flag has no foreign key to its session, so it outlives it.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from typing import Any, Optional

from app.repositories.db import connection


@dataclass(frozen=True)
class NewMessageFlag:
    session_id: str
    entry_uuid: Optional[str]
    block_position: int
    message_index: int
    role: str
    kind: str
    message_at: Optional[str]
    excerpt: str
    note: str = ""


@dataclass(frozen=True)
class NewIssue:
    title: str
    description: str
    repo: str
    issue_url: str


_INSERT_FLAG = (
    "INSERT INTO message_flags (session_id, entry_uuid, block_position, message_index, role, kind,"
    " message_at, excerpt, note, issue_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
)


def _flag_params(flag: NewMessageFlag, issue_id: Optional[int], created_at: str) -> tuple[Any, ...]:
    return (
        flag.session_id, flag.entry_uuid, flag.block_position, flag.message_index, flag.role, flag.kind,
        flag.message_at, flag.excerpt, flag.note, issue_id, created_at, created_at,
    )


def _get(conn: sqlite3.Connection, flag_id: int) -> Optional[dict[str, Any]]:
    row = conn.execute("SELECT * FROM message_flags WHERE id = ?", (flag_id,)).fetchone()
    return dict(row) if row is not None else None


def create_flag(flag: NewMessageFlag, created_at: str, issue_id: Optional[int] = None) -> dict[str, Any]:
    """Save a flag. A duplicate anchor or message index raises `sqlite3.IntegrityError`."""
    with connection.connect_history() as conn:
        cursor = conn.execute(_INSERT_FLAG, _flag_params(flag, issue_id, created_at))
        return _get(conn, cursor.lastrowid)


def get_flag(flag_id: int) -> Optional[dict[str, Any]]:
    with connection.connect_history() as conn:
        return _get(conn, flag_id)


def get_by_anchor(session_id: str, entry_uuid: str, block_position: int) -> Optional[dict[str, Any]]:
    with connection.connect_history() as conn:
        row = conn.execute(
            "SELECT * FROM message_flags WHERE session_id = ? AND entry_uuid = ? AND block_position = ?",
            (session_id, entry_uuid, block_position),
        ).fetchone()
    return dict(row) if row is not None else None


def get_by_index(session_id: str, message_index: int) -> Optional[dict[str, Any]]:
    with connection.connect_history() as conn:
        row = conn.execute(
            "SELECT * FROM message_flags WHERE session_id = ? AND message_index = ?", (session_id, message_index)
        ).fetchone()
    return dict(row) if row is not None else None


def list_flags(session_id: str) -> list[dict[str, Any]]:
    """A session's message flags in message order."""
    with connection.connect_history() as conn:
        rows = conn.execute(
            "SELECT * FROM message_flags WHERE session_id = ? ORDER BY message_index ASC", (session_id,)
        ).fetchall()
    return [dict(row) for row in rows]


def list_by_issues(issue_ids: list[int]) -> dict[int, list[dict[str, Any]]]:
    """The flags that are evidence for each issue id, oldest tagged first."""
    if not issue_ids:
        return {}
    marks = ",".join("?" * len(issue_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT * FROM message_flags WHERE issue_id IN ({marks}) ORDER BY updated_at ASC, id ASC", issue_ids
        ).fetchall()
    evidence: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        evidence.setdefault(row["issue_id"], []).append(dict(row))
    return evidence


def delete_flag(flag_id: int) -> bool:
    """Remove a flag. False when there was none."""
    with connection.connect_history() as conn:
        return conn.execute("DELETE FROM message_flags WHERE id = ?", (flag_id,)).rowcount > 0


def set_issue(flag_id: int, issue_id: int, evidence_note: str, updated_at: str) -> Optional[dict[str, Any]]:
    """Tag a flag to an issue (or change its issue). An unknown issue id raises `sqlite3.IntegrityError`."""
    with connection.connect_history() as conn:
        conn.execute(
            "UPDATE message_flags SET issue_id = ?, evidence_note = ?, updated_at = ? WHERE id = ?",
            (issue_id, evidence_note, updated_at, flag_id),
        )
        return _get(conn, flag_id)


def clear_issue(flag_id: int, updated_at: str) -> Optional[dict[str, Any]]:
    """Untag a flag; its evidence note goes with the link."""
    with connection.connect_history() as conn:
        conn.execute(
            "UPDATE message_flags SET issue_id = NULL, evidence_note = '', updated_at = ? WHERE id = ?",
            (updated_at, flag_id),
        )
        return _get(conn, flag_id)


def create_issue_with_flag(
    issue: NewIssue, flag: NewMessageFlag, created_at: str
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Write a written issue, its `found` session link and the flag pointing at it, all or nothing.

    Returns `(issue, flag)`. Any failure (for example the message is already flagged) saves nothing.
    """
    with connection.connect_history() as conn:
        cursor = conn.execute(
            "INSERT INTO flagged_issues (kind, title, description, repo, status, created_at, updated_at, issue_url)"
            " VALUES ('issue', ?, ?, ?, 'written', ?, ?, ?)",
            (issue.title, issue.description, issue.repo, created_at, created_at, issue.issue_url),
        )
        issue_id = cursor.lastrowid
        conn.execute(
            "INSERT INTO issue_sessions (issue_id, session_id, role, linked_at) VALUES (?, ?, 'found', ?)",
            (issue_id, flag.session_id, created_at),
        )
        flag_cursor = conn.execute(_INSERT_FLAG, _flag_params(flag, issue_id, created_at))
        issue_row = dict(conn.execute("SELECT * FROM flagged_issues WHERE id = ?", (issue_id,)).fetchone())
        return issue_row, _get(conn, flag_cursor.lastrowid)
