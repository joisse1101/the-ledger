"""Manual notes in `history.db`: text the user wrote, optionally tied to a session, optionally flagged, optionally
with a reminder. Plain SQL, dicts out.

Rules (known session, reminder day) live in the service; the CHECKs here are the backstop. A note has no foreign
key to its session, so it outlives it. `follow_up_id` is the follow-up of an issue the note was tagged to before
the upgrade; a flag on a note is a `note_flags` row, read back as `flag_follow_up_id` and as `flag_follow_up`
(`{id, kind, status, title}`, or None).
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from typing import Any, Optional

from app.repositories import session_log_store as log_store
from app.repositories.db import connection


@dataclass(frozen=True)
class NewNote:
    kind: str
    text: str
    session_id: Optional[str] = None
    next_action: str = ""
    remind_at: Optional[str] = None


_SELECT = (
    "SELECT notes.*, note_flags.follow_up_id AS flag_follow_up_id, f.kind AS flag_kind, f.status AS flag_status,"
    " f.title AS flag_title FROM notes LEFT JOIN note_flags ON note_flags.note_id = notes.id"
    " LEFT JOIN follow_ups f ON f.id = note_flags.follow_up_id"
)


def _note(row: sqlite3.Row) -> dict[str, Any]:
    note = dict(row)
    kind, status, title = note.pop("flag_kind"), note.pop("flag_status"), note.pop("flag_title")
    note["flag_follow_up"] = None if note["flag_follow_up_id"] is None else {
        "id": note["flag_follow_up_id"], "kind": kind, "status": status, "title": title,
    }
    return note


def _get(conn: sqlite3.Connection, note_id: int) -> Optional[dict[str, Any]]:
    row = conn.execute(f"{_SELECT} WHERE notes.id = ?", (note_id,)).fetchone()
    return _note(row) if row is not None else None


def create_note(
    note: NewNote, created_at: str, follow_up: Optional[log_store.NewFollowUp] = None, session_title: str = "",
    action_id: Optional[str] = None,
) -> dict[str, Any]:
    """Save a note. With `follow_up` the note is flagged: the follow-up, its `flagged` event and the note flag
    are saved in the same transaction. A blank text raises `sqlite3.IntegrityError`."""
    with connection.connect_history() as conn:
        note_id = conn.execute(
            "INSERT INTO notes (kind, text, session_id, next_action, remind_at, created_at, updated_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            (note.kind, note.text, note.session_id, note.next_action, note.remind_at, created_at, created_at),
        ).lastrowid
        if follow_up is not None:
            _insert_flag(conn, note_id, note.session_id, follow_up, created_at, session_title, action_id)
        return _get(conn, note_id)


def _insert_flag(
    conn: sqlite3.Connection, note_id: int, session_id: Optional[str], follow_up: log_store.NewFollowUp,
    created_at: str, session_title: str, action_id: Optional[str],
) -> None:
    event = log_store.NewEvent("flagged", "you", session_id, session_title)
    saved = log_store.insert_follow_up(conn, follow_up, event, created_at, action_id)
    conn.execute(
        "INSERT INTO note_flags (note_id, follow_up_id, created_at) VALUES (?, ?, ?)",
        (note_id, saved["id"], created_at),
    )


def flag_note(
    note_id: int, follow_up: log_store.NewFollowUp, created_at: str, session_title: str = ""
) -> Optional[dict[str, Any]]:
    """Flag a note that exists: its follow-up, the `flagged` event and the note flag, all or nothing. A second
    flag raises `sqlite3.IntegrityError`. None when there is no note."""
    with connection.connect_history() as conn:
        note = _get(conn, note_id)
        if note is None:
            return None
        _insert_flag(conn, note_id, note["session_id"], follow_up, created_at, session_title, None)
        return _get(conn, note_id)


def get_note(note_id: int) -> Optional[dict[str, Any]]:
    with connection.connect_history() as conn:
        return _get(conn, note_id)


def list_notes(session_id: Optional[str] = None, follow_up_id: Optional[int] = None) -> list[dict[str, Any]]:
    """Notes of one session and/or on one follow-up, flagged or tagged (all when neither), oldest first."""
    clauses, params = [], []
    if session_id is not None:
        clauses.append("notes.session_id = ?")
        params.append(session_id)
    if follow_up_id is not None:
        clauses.append("(notes.follow_up_id = ? OR note_flags.follow_up_id = ?)")
        params.extend([follow_up_id, follow_up_id])
    where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
    with connection.connect_history() as conn:
        rows = conn.execute(f"{_SELECT}{where} ORDER BY notes.created_at ASC, notes.id ASC", params).fetchall()
    return [_note(row) for row in rows]


def list_by_follow_ups(follow_up_ids: list[int]) -> dict[int, list[dict[str, Any]]]:
    """The notes on each follow-up id, flagged or tagged, oldest first."""
    if not follow_up_ids:
        return {}
    marks = ",".join("?" * len(follow_up_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"{_SELECT} WHERE notes.follow_up_id IN ({marks}) OR note_flags.follow_up_id IN ({marks})"
            " ORDER BY notes.created_at ASC, notes.id ASC",
            [*follow_up_ids, *follow_up_ids],
        ).fetchall()
    notes: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        for follow_up_id in {row["follow_up_id"], row["flag_follow_up_id"]}:
            if follow_up_id in follow_up_ids:
                notes.setdefault(follow_up_id, []).append(_note(row))
    return notes


def list_due(now: str) -> list[dict[str, Any]]:
    """Notes whose reminder is due (`remind_at <= now`) and not Done, earliest reminder first."""
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"{_SELECT} WHERE notes.remind_at <= ? AND notes.done_at IS NULL ORDER BY notes.remind_at ASC, notes.id ASC",
            (now,)
        ).fetchall()
    return [_note(row) for row in rows]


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


_EDITABLE = ("text", "session_id", "next_action", "remind_at")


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
    """Undo: remove a note and its flag. The follow-up a flag made goes too while nothing else uses it: still
    Waiting with only its `flagged` event, no linked issue (a removed one counts), no other flag, note or handover.
    False when no note."""
    with connection.connect_history() as conn:
        note = _get(conn, note_id)
        if note is None:
            return False
        conn.execute("DELETE FROM notes WHERE id = ?", (note_id,))  # the note flag goes with it
        follow_up_id = note["flag_follow_up_id"]
        if follow_up_id is not None and _is_untouched(conn, follow_up_id):
            conn.execute("DELETE FROM follow_up_events WHERE follow_up_id = ?", (follow_up_id,))
            conn.execute("DELETE FROM follow_ups WHERE id = ?", (follow_up_id,))
        return True


def _is_untouched(conn: sqlite3.Connection, follow_up_id: int) -> bool:
    for table in ("notes", "note_flags", "message_flags", "checkpoint_flags", "handovers", "follow_up_issues"):
        if conn.execute(f"SELECT 1 FROM {table} WHERE follow_up_id = ? LIMIT 1", (follow_up_id,)).fetchone():
            return False
    kinds = [row["kind"] for row in conn.execute(
        "SELECT kind FROM follow_up_events WHERE follow_up_id = ?", (follow_up_id,)
    )]
    follow_up = conn.execute("SELECT status FROM follow_ups WHERE id = ?", (follow_up_id,)).fetchone()
    return kinds == ["flagged"] and follow_up["status"] == "waiting"
