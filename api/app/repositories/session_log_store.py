"""The session log in `history.db`: checkpoints, handovers, follow-ups and their events.

Plain SQL, dicts out. Rules (valid kinds, known sessions, the status a follow-up's events give) live in the
service and the domain.
"""

from __future__ import annotations

import sqlite3
import uuid
from dataclasses import dataclass
from typing import Any, Callable, Optional

from app.core.linked_issue import IssueRef
from app.repositories.db import connection, linked_issue_rows

CHECKPOINT_SOURCES = ("ledger", "session")
CHECKPOINT_STATES = ("ok", "failed")
FOLLOW_UP_KINDS = connection.FOLLOW_UP_KINDS
FOLLOW_UP_STATUSES = connection.FOLLOW_UP_STATUSES
FOLLOW_UP_EVENT_KINDS = connection.FOLLOW_UP_EVENT_KINDS
# The events Undo may take back.
UNDOABLE_EVENT_KINDS = ("picked_up", "linked", "dismissed", "done", "reopened")
# The undone events Restore may put back, with the Mark done that the same undo took.
RESTORABLE_EVENT_KINDS = ("picked_up", "linked", "dismissed")


def _dict(row: Optional[sqlite3.Row]) -> Optional[dict[str, Any]]:
    return dict(row) if row is not None else None


def add_checkpoint(
    session_id: str, created_at: str, summary: str, source: str, state: str,
    through_line: Optional[int], error: str,
) -> dict[str, Any]:
    with connection.connect_history() as conn:
        cursor = conn.execute(
            "INSERT INTO checkpoints (session_id, created_at, summary, source, state, through_line, error)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            (session_id, created_at, summary, source, state, through_line, error),
        )
        return dict(conn.execute("SELECT * FROM checkpoints WHERE id = ?", (cursor.lastrowid,)).fetchone())


def list_checkpoints(session_id: str) -> list[dict[str, Any]]:
    """A session's checkpoints, newest first."""
    with connection.connect_history() as conn:
        rows = conn.execute(
            "SELECT * FROM checkpoints WHERE session_id = ? ORDER BY created_at DESC, id DESC", (session_id,)
        ).fetchall()
    return [dict(row) for row in rows]


def get_checkpoint(session_id: str, checkpoint_id: int) -> Optional[dict[str, Any]]:
    """One checkpoint of the session, or None."""
    with connection.connect_history() as conn:
        return _dict(conn.execute(
            "SELECT * FROM checkpoints WHERE session_id = ? AND id = ?", (session_id, checkpoint_id)
        ).fetchone())


def checkpoint_stats(session_ids: list[str]) -> dict[str, dict[str, Any]]:
    """Per session id with checkpoints: `count`, `latest` (the newest checkpoint row) and `latest_ok` (the newest
    one that worked, or None)."""
    if not session_ids:
        return {}
    marks = ",".join("?" * len(session_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT * FROM checkpoints WHERE session_id IN ({marks}) ORDER BY created_at ASC, id ASC",
            session_ids,
        ).fetchall()
    stats: dict[str, dict[str, Any]] = {}
    for row in rows:
        entry = stats.setdefault(row["session_id"], {"count": 0, "latest": None, "latest_ok": None})
        entry["count"] += 1
        entry["latest"] = dict(row)
        if row["state"] == "ok":
            entry["latest_ok"] = entry["latest"]
    return stats


def latest_ok_checkpoint_times(session_ids: list[str]) -> dict[str, str]:
    """Per session id, the `created_at` of its newest ok checkpoint the Ledger wrote (a summary)."""
    if not session_ids:
        return {}
    marks = ",".join("?" * len(session_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT session_id, MAX(created_at) AS at FROM checkpoints WHERE session_id IN ({marks}) "
            "AND state = 'ok' AND source = 'ledger' GROUP BY session_id",
            session_ids,
        ).fetchall()
    return {row["session_id"]: row["at"] for row in rows}


def add_handover(
    session_id: str, created_at: str, pointer: str, text: str, message_count: Optional[int] = None,
    source: str = "ledger",
) -> dict[str, Any]:
    with connection.connect_history() as conn:
        cursor = conn.execute(
            "INSERT INTO handovers (session_id, created_at, pointer, text, message_count, source)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (session_id, created_at, pointer, text, message_count, source),
        )
        return dict(conn.execute("SELECT * FROM handovers WHERE id = ?", (cursor.lastrowid,)).fetchone())


def set_handover_message_count(handover_id: int, message_count: int) -> None:
    """Give a handover that has no message count yet its count. A count already there stays."""
    with connection.connect_history() as conn:
        conn.execute(
            "UPDATE handovers SET message_count = ? WHERE id = ? AND message_count IS NULL",
            (message_count, handover_id),
        )


def count_handovers(session_id: str) -> int:
    with connection.connect_history() as conn:
        return conn.execute("SELECT COUNT(*) FROM handovers WHERE session_id = ?", (session_id,)).fetchone()[0]


# A handover with its follow-up: `open` is true while the follow-up is Waiting (a handover with no follow-up
# is open), which is what keeps a session Handed over. The follow-up's title and status ride along for the card.
_HANDOVER_SELECT = (
    "SELECT h.*, f.title AS follow_up_title, f.status AS follow_up_status,"
    " (h.follow_up_id IS NULL OR f.status = 'waiting') AS open"
    " FROM handovers h LEFT JOIN follow_ups f ON f.id = h.follow_up_id"
)


def _handover(row: sqlite3.Row) -> dict[str, Any]:
    handover = dict(row)
    handover["open"] = bool(handover["open"])
    return handover


def latest_handover(session_id: str) -> Optional[dict[str, Any]]:
    with connection.connect_history() as conn:
        row = conn.execute(
            f"{_HANDOVER_SELECT} WHERE h.session_id = ? ORDER BY h.created_at DESC, h.id DESC LIMIT 1",
            (session_id,),
        ).fetchone()
    return _handover(row) if row is not None else None


def handover_by_pointer(session_id: str, pointer: str) -> Optional[dict[str, Any]]:
    """The newest handover of a session saved under this file name (older ones stay readable as evidence)."""
    with connection.connect_history() as conn:
        row = conn.execute(
            f"{_HANDOVER_SELECT} WHERE h.session_id = ? AND h.pointer = ? ORDER BY h.id DESC LIMIT 1",
            (session_id, pointer),
        ).fetchone()
    return _handover(row) if row is not None else None


def latest_handovers(session_ids: list[str]) -> dict[str, dict[str, Any]]:
    """The newest handover of each session id that has one."""
    if not session_ids:
        return {}
    marks = ",".join("?" * len(session_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"{_HANDOVER_SELECT} WHERE h.session_id IN ({marks}) ORDER BY h.created_at ASC, h.id ASC",
            session_ids,
        ).fetchall()
    return {row["session_id"]: _handover(row) for row in rows}


def latest_handover_of_follow_up(follow_up_id: int) -> Optional[dict[str, Any]]:
    """The newest handover written for a follow-up."""
    with connection.connect_history() as conn:
        row = conn.execute(
            f"{_HANDOVER_SELECT} WHERE h.follow_up_id = ? ORDER BY h.created_at DESC, h.id DESC LIMIT 1",
            (follow_up_id,),
        ).fetchone()
    return _handover(row) if row is not None else None


def latest_handovers_of_follow_ups(follow_up_ids: list[int]) -> dict[int, dict[str, Any]]:
    """The newest handover written for each follow-up id that has one, in one query."""
    if not follow_up_ids:
        return {}
    marks = ",".join("?" * len(follow_up_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"{_HANDOVER_SELECT} WHERE h.follow_up_id IN ({marks}) ORDER BY h.created_at ASC, h.id ASC",
            follow_up_ids,
        ).fetchall()
    return {row["follow_up_id"]: _handover(row) for row in rows}


def record_handover_failure(session_id: str, created_at: str, error: str) -> dict[str, Any]:
    """Remember that the last handover attempt failed. One row per session: a new failure replaces it."""
    with connection.connect_history() as conn:
        conn.execute(
            "INSERT INTO handover_failures (session_id, created_at, error) VALUES (?, ?, ?)"
            " ON CONFLICT(session_id) DO UPDATE SET created_at = excluded.created_at, error = excluded.error",
            (session_id, created_at, error),
        )
    return {"session_id": session_id, "created_at": created_at, "error": error}


def clear_handover_failure(session_id: str) -> None:
    with connection.connect_history() as conn:
        conn.execute("DELETE FROM handover_failures WHERE session_id = ?", (session_id,))


def handover_failures(session_ids: list[str]) -> dict[str, dict[str, Any]]:
    """The last failed handover attempt of each session id that has one."""
    if not session_ids:
        return {}
    marks = ",".join("?" * len(session_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT * FROM handover_failures WHERE session_id IN ({marks})", session_ids
        ).fetchall()
    return {row["session_id"]: dict(row) for row in rows}


# ---- Follow-ups and their events ----

# Given the follow-up row and its events that are not undone (oldest first), the status to store.
StatusOf = Callable[[dict[str, Any], list[dict[str, Any]]], str]
# Given the open transaction and the follow-up's id, save what belongs with it (a flag).
Attach = Callable[[sqlite3.Connection, int], object]
# Given the follow-up rows (None for an unknown id) and every event of each, by follow-up id: raises when the
# events to add no longer apply.
Check = Callable[[dict[int, Optional[dict[str, Any]]], dict[int, list[dict[str, Any]]]], None]


@dataclass(frozen=True)
class NewFollowUp:
    kind: str
    title: str
    note: str = ""
    project: str = ""
    issues: tuple[IssueRef, ...] = ()  # existing issues linked from the start, in order


@dataclass(frozen=True)
class NewEvent:
    kind: str
    how: str
    session_id: Optional[str] = None
    session_title: str = ""
    pointer: str = ""
    message_count: Optional[int] = None


def new_action_id() -> str:
    """The id of one user action or one detection; Undo takes back every event that has it."""
    return uuid.uuid4().hex


def _get_follow_up(conn: sqlite3.Connection, follow_up_id: int) -> Optional[dict[str, Any]]:
    return _dict(conn.execute("SELECT * FROM follow_ups WHERE id = ?", (follow_up_id,)).fetchone())


def _end_restore(conn: sqlite3.Connection, follow_up_id: int) -> None:
    """Something else happened on the follow-up: its earlier undo can no longer be restored."""
    conn.execute(
        "UPDATE follow_up_events SET is_restorable = 0 WHERE follow_up_id = ? AND is_restorable = 1",
        (follow_up_id,),
    )


def _insert_event(
    conn: sqlite3.Connection, follow_up_id: int, action_id: str, event: NewEvent, created_at: str
) -> None:
    _end_restore(conn, follow_up_id)
    conn.execute(
        "INSERT INTO follow_up_events (follow_up_id, action_id, kind, how, session_id, session_title, pointer,"
        " message_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (follow_up_id, action_id, event.kind, event.how, event.session_id, event.session_title, event.pointer,
         event.message_count, created_at),
    )


def insert_follow_up(
    conn: sqlite3.Connection, follow_up: NewFollowUp, event: NewEvent, created_at: str,
    action_id: Optional[str] = None,
) -> dict[str, Any]:
    """A new Waiting follow-up, its linked issues and its first event, inside the caller's transaction. The flag
    stores use this to save a flag with its follow-up, all or nothing."""
    follow_up_id = conn.execute(
        "INSERT INTO follow_ups (kind, title, note, project, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        (follow_up.kind, follow_up.title, follow_up.note, follow_up.project, created_at, created_at),
    ).lastrowid
    for ref in follow_up.issues:
        linked_issue_rows.insert(conn, follow_up_id, ref, created_at)
    _insert_event(conn, follow_up_id, action_id or new_action_id(), event, created_at)
    return _get_follow_up(conn, follow_up_id)


def create_follow_up(
    follow_up: NewFollowUp, event: NewEvent, created_at: str, action_id: Optional[str] = None
) -> dict[str, Any]:
    """A follow-up with no message, checkpoint or note flag (a flag on a session)."""
    with connection.connect_history() as conn:
        return insert_follow_up(conn, follow_up, event, created_at, action_id)


def create_handover_follow_up(
    follow_up: NewFollowUp, handover_id: int, event: NewEvent, created_at: str, action_id: Optional[str] = None,
    attach: Optional[Attach] = None,
) -> dict[str, Any]:
    """The follow-up a handover makes, its first event, the handover's link to it and what `attach` saves, in one
    transaction."""
    with connection.connect_history() as conn:
        row = insert_follow_up(conn, follow_up, event, created_at, action_id)
        conn.execute("UPDATE handovers SET follow_up_id = ? WHERE id = ?", (row["id"], handover_id))
        if attach is not None:
            attach(conn, row["id"])
        return row


def get_follow_up(follow_up_id: int) -> Optional[dict[str, Any]]:
    with connection.connect_history() as conn:
        return _get_follow_up(conn, follow_up_id)


def update_follow_up(
    follow_up_id: int, updated_at: str, title: Optional[str] = None, note: Optional[str] = None
) -> Optional[dict[str, Any]]:
    """Set the given fields (None leaves one as it was). The status changes only through events."""
    with connection.connect_history() as conn:
        conn.execute(
            "UPDATE follow_ups SET updated_at = ?, title = COALESCE(?, title), note = COALESCE(?, note) WHERE id = ?",
            (updated_at, title, note, follow_up_id),
        )
        return _get_follow_up(conn, follow_up_id)


# The sessions a follow-up belongs to: it was flagged in one, handed over from it or continued in it.
_SESSION_FOLLOW_UPS = (
    "SELECT follow_up_id FROM follow_up_events WHERE session_id = ? AND undone_at IS NULL"
    " AND kind IN ('flagged', 'handover_written', 'picked_up', 'linked')"
    " UNION SELECT follow_up_id FROM message_flags WHERE session_id = ?"
    " UNION SELECT follow_up_id FROM checkpoint_flags WHERE session_id = ?"
    " UNION SELECT nf.follow_up_id FROM note_flags nf JOIN notes n ON n.id = nf.note_id WHERE n.session_id = ?"
)


def list_follow_ups(
    status: Optional[str] = None, kind: Optional[str] = None, session_id: Optional[str] = None
) -> list[dict[str, Any]]:
    """Follow-ups newest first, optionally of one status, one kind or one session."""
    clauses, params = [], []
    if status is not None:
        clauses.append("status = ?")
        params.append(status)
    if kind is not None:
        clauses.append("kind = ?")
        params.append(kind)
    if session_id is not None:
        clauses.append(f"id IN ({_SESSION_FOLLOW_UPS})")
        params.extend([session_id] * 4)
    where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
    with connection.connect_history() as conn:
        rows = conn.execute(f"SELECT * FROM follow_ups{where} ORDER BY created_at DESC, id DESC", params).fetchall()
    return [dict(row) for row in rows]


def _events_of(conn: sqlite3.Connection, follow_up_id: int) -> list[dict[str, Any]]:
    """The events that count: the ones not undone, oldest first."""
    rows = conn.execute(
        "SELECT * FROM follow_up_events WHERE follow_up_id = ? AND undone_at IS NULL ORDER BY id ASC",
        (follow_up_id,),
    ).fetchall()
    return [dict(row) for row in rows]


def _restate(conn: sqlite3.Connection, follow_up_id: int, updated_at: str, status_of: StatusOf) -> dict[str, Any]:
    """Store the status the follow-up's events give. The caller's transaction holds the write."""
    status = status_of(_get_follow_up(conn, follow_up_id), _events_of(conn, follow_up_id))
    conn.execute(
        "UPDATE follow_ups SET status = ?, updated_at = ? WHERE id = ?", (status, updated_at, follow_up_id)
    )
    return _get_follow_up(conn, follow_up_id)


def add_event(
    follow_up_id: int, action_id: str, event: NewEvent, created_at: str, status_of: StatusOf,
    handover_id: Optional[int] = None, title: Optional[str] = None, note: Optional[str] = None,
    attach: Optional[Attach] = None,
) -> dict[str, Any]:
    """Append an event and store the status the events now give. When given, also link the handover `handover_id`
    to the follow-up, set its `title` and `note` and save what `attach` saves. All in one transaction. Returns the
    follow-up row."""
    with connection.connect_history() as conn:
        _insert_event(conn, follow_up_id, action_id, event, created_at)
        if handover_id is not None:
            conn.execute("UPDATE handovers SET follow_up_id = ? WHERE id = ?", (follow_up_id, handover_id))
        conn.execute(
            "UPDATE follow_ups SET title = COALESCE(?, title), note = COALESCE(?, note) WHERE id = ?",
            (title, note, follow_up_id),
        )
        if attach is not None:
            attach(conn, follow_up_id)
        return _restate(conn, follow_up_id, created_at, status_of)


def add_checked_events(
    events: dict[int, list[NewEvent]], action_id: str, created_at: str, status_of: StatusOf, check: Check
) -> None:
    """Append the events of one action, by follow-up id, all or nothing. `check` gets the follow-up rows and
    every event of each, undone ones included, read under the write lock, so nothing changes between the check
    and the write. What it raises passes through, with nothing changed."""
    with connection.connect_history() as conn:
        conn.execute("BEGIN IMMEDIATE")
        rows = {follow_up_id: _get_follow_up(conn, follow_up_id) for follow_up_id in events}
        check(rows, _all_events(conn, list(events)))
        for follow_up_id, new_events in events.items():
            for event in new_events:
                _insert_event(conn, follow_up_id, action_id, event, created_at)
            _restate(conn, follow_up_id, created_at, status_of)


def follow_ups_of_action(action_id: str) -> list[int]:
    """The ids of the follow-ups with a step Undo may take back under `action_id`, undone ones included."""
    marks = ",".join("?" * len(UNDOABLE_EVENT_KINDS))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT DISTINCT follow_up_id FROM follow_up_events WHERE action_id = ? AND kind IN ({marks})"
            " ORDER BY follow_up_id",
            (action_id, *UNDOABLE_EVENT_KINDS),
        ).fetchall()
    return [row["follow_up_id"] for row in rows]


def undo_actions(
    action_id: str, undone_at: str, status_of: StatusOf, message_counts: dict[int, Optional[int]],
    only_if_last: bool = False,
) -> tuple[list[int], list[int]]:
    """Mark one action's events as undone on each follow-up of `message_counts`, and store the status the other
    events give, in one transaction. Undoing a link also marks a later Mark done. The count (the handover
    session's messages now) is kept on the marked events. An earlier undo can no longer be restored after this.

    A follow-up reopened after the action is passed over, and with `only_if_last` so is one with any step after
    it. Returns the ids undone and the ids passed over; a follow-up with nothing of the action left to undo is
    in neither.
    """
    undone: list[int] = []
    passed_over: list[int] = []
    with connection.connect_history() as conn:
        conn.execute("BEGIN IMMEDIATE")  # so two requests cannot both find the action not yet undone
        for follow_up_id, message_count in message_counts.items():
            events = _events_of(conn, follow_up_id)
            action = [e for e in events if e["action_id"] == action_id and e["kind"] in UNDOABLE_EVENT_KINDS]
            if not action:
                continue
            later = [e for e in events if e["id"] > action[0]["id"]]
            reopened = any(e["kind"] == "reopened" for e in later)
            if reopened or (only_if_last and events[-1]["id"] != action[-1]["id"]):
                passed_over.append(follow_up_id)
                continue
            ids = {e["id"] for e in action}
            if any(e["kind"] == "linked" for e in action):
                ids.update(e["id"] for e in later if e["kind"] == "done")
            _end_restore(conn, follow_up_id)
            conn.executemany(
                "UPDATE follow_up_events SET undone_at = ?, message_count = ?, is_restorable = 1 WHERE id = ?",
                [(undone_at, message_count, event_id) for event_id in sorted(ids)],
            )
            _restate(conn, follow_up_id, undone_at, status_of)
            undone.append(follow_up_id)
    return undone, passed_over


def undo_action(
    follow_up_id: int, action_id: str, undone_at: str, status_of: StatusOf, message_count: Optional[int] = None
) -> Optional[dict[str, Any]]:
    """`undo_actions` on one follow-up. Returns its row, or None with nothing changed when it has no such action
    that can still be undone: unknown, already undone, not an undoable step, or older than a reopen."""
    undone, _ = undo_actions(action_id, undone_at, status_of, {follow_up_id: message_count})
    return get_follow_up(follow_up_id) if undone else None


def restore_action(
    follow_up_id: int, action_id: str, restored_at: str, status_of: StatusOf
) -> Optional[dict[str, Any]]:
    """Put back the undone link, pickup or refused suggestion of `action_id`, with everything the same undo took, and store the
    status the events give. The message count Undo kept on them is cleared: a link, a pickup and Mark done
    carry none of their own.

    Returns the follow-up row, or None with nothing changed when that undo is not the newest thing that happened
    on the follow-up, or the action is no undone link, pickup or refused suggestion of it.
    """
    with connection.connect_history() as conn:
        conn.execute("BEGIN IMMEDIATE")  # so no step can be recorded between the check and the write
        marks = ",".join("?" * len(RESTORABLE_EVENT_KINDS))
        found = conn.execute(
            "SELECT 1 FROM follow_up_events WHERE follow_up_id = ? AND action_id = ? AND is_restorable = 1"
            f" AND kind IN ({marks})",
            (follow_up_id, action_id, *RESTORABLE_EVENT_KINDS),
        ).fetchone()
        if found is None:
            return None
        conn.execute(
            "UPDATE follow_up_events SET undone_at = NULL, message_count = NULL, is_restorable = 0"
            " WHERE follow_up_id = ? AND is_restorable = 1",
            (follow_up_id,),
        )
        return _restate(conn, follow_up_id, restored_at, status_of)


def _all_events(conn: sqlite3.Connection, follow_up_ids: list[int]) -> dict[int, list[dict[str, Any]]]:
    marks = ",".join("?" * len(follow_up_ids))
    rows = conn.execute(
        f"SELECT * FROM follow_up_events WHERE follow_up_id IN ({marks}) ORDER BY id ASC", follow_up_ids
    ).fetchall()
    events: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        events.setdefault(row["follow_up_id"], []).append(dict(row))
    return events


def list_events(follow_up_ids: list[int]) -> dict[int, list[dict[str, Any]]]:
    """The events of each follow-up id, undone ones included, oldest first (ids with none are left out)."""
    if not follow_up_ids:
        return {}
    with connection.connect_history() as conn:
        return _all_events(conn, follow_up_ids)


def handover_follow_ups_continued_by(session_ids: list[str]) -> list[int]:
    """The ids of the handover follow-ups any of these sessions picked up or was linked to, by an event that is
    not undone."""
    if not session_ids:
        return []
    marks = ",".join("?" * len(session_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            "SELECT DISTINCT e.follow_up_id FROM follow_up_events e JOIN follow_ups f ON f.id = e.follow_up_id"
            f" WHERE e.session_id IN ({marks}) AND e.undone_at IS NULL AND f.kind = 'handover'"
            " AND e.kind IN ('picked_up', 'linked')",
            session_ids,
        ).fetchall()
    return [row["follow_up_id"] for row in rows]


# Each source selects one `session_id` row per counted flag. A message or checkpoint flag counts while it
# exists, whatever its follow-up's status.
_FLAG_SOURCES = ("SELECT session_id FROM message_flags", "SELECT session_id FROM checkpoint_flags")

# A follow-up flagged on the session itself, not Done. One that a message or checkpoint flag of the same session
# points at is already counted by that flag, and a handover is not a flag.
_FLAGGED_ON_SESSION = (
    " FROM follow_up_events e JOIN follow_ups f ON f.id = e.follow_up_id"
    " WHERE e.kind = 'flagged' AND e.session_id IS NOT NULL AND e.undone_at IS NULL"
    " AND f.kind != 'handover' AND f.status != 'done' AND NOT EXISTS ("
    "SELECT 1 FROM message_flags m WHERE m.follow_up_id = e.follow_up_id AND m.session_id = e.session_id"
    " UNION ALL SELECT 1 FROM checkpoint_flags c"
    " WHERE c.follow_up_id = e.follow_up_id AND c.session_id = e.session_id)"
)


def open_flag_counts(session_ids: list[str]) -> dict[str, int]:
    """Per session id, its flag count: message flags, checkpoint flags, and the follow-ups flagged on the
    session itself that are not Done.

    Ids with none are left out. The Timeline, the sessions list and the progress report all read this.
    """
    if not session_ids:
        return {}
    marks = ",".join("?" * len(session_ids))
    on_session = f"SELECT session_id FROM (SELECT DISTINCT e.follow_up_id, e.session_id{_FLAGGED_ON_SESSION})"
    union = " UNION ALL ".join((*_FLAG_SOURCES, on_session))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT session_id, COUNT(*) AS n FROM ({union}) WHERE session_id IN ({marks}) GROUP BY session_id",
            session_ids,
        ).fetchall()
    return {row["session_id"]: row["n"] for row in rows}


def purge_session(session_id: str) -> dict[str, int]:
    """Delete one session's log rows: its checkpoints, handovers and last handover failure.

    Follow-ups, their events, the flags and the notes are kept on purpose: they are evidence and history that
    outlive the session.
    Returns the rows deleted per table.
    """
    deleted: dict[str, int] = {}
    with connection.connect_history() as conn:
        for table in ("checkpoints", "handovers", "handover_failures"):
            deleted[table] = conn.execute(f"DELETE FROM {table} WHERE session_id = ?", (session_id,)).rowcount
    return deleted
