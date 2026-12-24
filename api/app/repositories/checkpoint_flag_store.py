"""Checkpoint flags in `history.db`: a mark on one row of a session's checkpoint history (the Started row,
a checkpoint or a note the session wrote). Each flag has one follow-up.

Plain SQL, dicts out. Rules (known rows, excerpt caps, note length) live in the service; the CHECKs and
unique indexes here are the backstop. A flag has no foreign key to its session or checkpoint, so it
outlives both.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from typing import Any, Optional

from app.repositories import session_log_store as log_store
from app.repositories.db import connection


@dataclass(frozen=True)
class NewCheckpointFlag:
    session_id: str
    checkpoint_id: Optional[int]  # None for the Started row
    row_at: Optional[str]
    excerpt: str


def row_kind(flag: dict[str, Any]) -> str:
    """'started' for the Started row (no checkpoint id), else 'checkpoint' (a note the session wrote is one too)."""
    return "started" if flag["checkpoint_id"] is None else "checkpoint"


def _get(conn: sqlite3.Connection, flag_id: int) -> Optional[dict[str, Any]]:
    row = conn.execute("SELECT * FROM checkpoint_flags WHERE id = ?", (flag_id,)).fetchone()
    return dict(row) if row is not None else None


def create_flag(
    flag: NewCheckpointFlag, follow_up: log_store.NewFollowUp, created_at: str, session_title: str = "",
    action_id: Optional[str] = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Save a flag with its follow-up and `flagged` event, all or nothing. The user's note goes on the follow-up.

    Returns `(follow_up, flag)`. A second flag on a row raises `sqlite3.IntegrityError`.
    """
    event = log_store.NewEvent("flagged", "you", flag.session_id, session_title)
    with connection.connect_history() as conn:
        saved = log_store.insert_follow_up(conn, follow_up, event, created_at, action_id)
        return saved, _get(conn, insert_flag(conn, flag, saved["id"], created_at))


def insert_flag(conn: sqlite3.Connection, flag: NewCheckpointFlag, follow_up_id: int, created_at: str) -> int:
    """The flag row of a follow-up, inside the caller's transaction; returns its id."""
    return conn.execute(
        "INSERT INTO checkpoint_flags (session_id, checkpoint_id, row_at, excerpt, follow_up_id,"
        " created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (flag.session_id, flag.checkpoint_id, flag.row_at, flag.excerpt, follow_up_id, created_at, created_at),
    ).lastrowid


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


def list_by_follow_ups(follow_up_ids: list[int]) -> dict[int, list[dict[str, Any]]]:
    """The flags of each follow-up id, oldest flagged first."""
    if not follow_up_ids:
        return {}
    marks = ",".join("?" * len(follow_up_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT * FROM checkpoint_flags WHERE follow_up_id IN ({marks}) ORDER BY created_at ASC, id ASC",
            follow_up_ids,
        ).fetchall()
    flags: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        flags.setdefault(row["follow_up_id"], []).append(dict(row))
    return flags


def set_note(flag_id: int, note: str, updated_at: str) -> Optional[dict[str, Any]]:
    """Change the note of a flag. It lives on the follow-up, except on a flag of an older issue that shares its
    follow-up with other flags: there it is the flag's own. None when there is no flag."""
    with connection.connect_history() as conn:
        flag = _get(conn, flag_id)
        if flag is None:
            return None
        flags_of_follow_up = conn.execute(
            "SELECT (SELECT COUNT(*) FROM checkpoint_flags WHERE follow_up_id = ?)"
            " + (SELECT COUNT(*) FROM message_flags WHERE follow_up_id = ?)",
            (flag["follow_up_id"], flag["follow_up_id"]),
        ).fetchone()[0]
        if flags_of_follow_up > 1:
            conn.execute("UPDATE checkpoint_flags SET note = ? WHERE id = ?", (note, flag_id))
        else:
            conn.execute(
                "UPDATE follow_ups SET note = ?, updated_at = ? WHERE id = ?",
                (note, updated_at, flag["follow_up_id"]),
            )
        conn.execute("UPDATE checkpoint_flags SET updated_at = ? WHERE id = ?", (updated_at, flag_id))
        return _get(conn, flag_id)
