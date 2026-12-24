"""Message flags in `history.db`: a mark on one message of a session. Each flag has one follow-up.

Plain SQL, dicts out. Rules (known messages, excerpt caps, one flag per message) live in the service;
the unique constraints here are the backstop. A flag has no foreign key to its session, so it outlives it.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from typing import Any, Optional

from app.repositories import session_log_store as log_store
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


def _get(conn: sqlite3.Connection, flag_id: int) -> Optional[dict[str, Any]]:
    row = conn.execute("SELECT * FROM message_flags WHERE id = ?", (flag_id,)).fetchone()
    return dict(row) if row is not None else None


def create_flag(
    flag: NewMessageFlag, follow_up: log_store.NewFollowUp, created_at: str, session_title: str = "",
    action_id: Optional[str] = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Save a flag with its follow-up and `flagged` event, all or nothing. The user's note goes on the follow-up.

    Returns `(follow_up, flag)`. A duplicate anchor or message index raises `sqlite3.IntegrityError`.
    """
    event = log_store.NewEvent("flagged", "you", flag.session_id, session_title)
    with connection.connect_history() as conn:
        saved = log_store.insert_follow_up(conn, follow_up, event, created_at, action_id)
        return saved, _get(conn, insert_flag(conn, flag, saved["id"], created_at))


def insert_flag(conn: sqlite3.Connection, flag: NewMessageFlag, follow_up_id: int, created_at: str) -> int:
    """The flag row of a follow-up, inside the caller's transaction; returns its id."""
    return conn.execute(
        "INSERT INTO message_flags (session_id, entry_uuid, block_position, message_index, role, kind,"
        " message_at, excerpt, follow_up_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (flag.session_id, flag.entry_uuid, flag.block_position, flag.message_index, flag.role, flag.kind,
         flag.message_at, flag.excerpt, follow_up_id, created_at, created_at),
    ).lastrowid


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


def list_by_follow_ups(follow_up_ids: list[int]) -> dict[int, list[dict[str, Any]]]:
    """The flags of each follow-up id, oldest flagged first."""
    if not follow_up_ids:
        return {}
    marks = ",".join("?" * len(follow_up_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT * FROM message_flags WHERE follow_up_id IN ({marks}) ORDER BY created_at ASC, id ASC",
            follow_up_ids,
        ).fetchall()
    flags: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        flags.setdefault(row["follow_up_id"], []).append(dict(row))
    return flags
