"""The session log in `history.db`: checkpoints, handovers, flagged issues and their session links.

Plain SQL, dicts out. Rules (valid kinds, known sessions) live in the service.
"""

from __future__ import annotations

import sqlite3
from typing import Any, Callable, Optional

from app.repositories.db import connection

CHECKPOINT_SOURCES = ("ledger", "session")
CHECKPOINT_STATES = ("ok", "failed")
ISSUE_KINDS = ("issue", "bookmark")
ISSUE_STATUSES = ("open", "handed-over", "resumed", "written", "closed")
LINK_ROLES = ("found", "working")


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
    """Per session id with checkpoints: `count` and `latest` (the newest checkpoint row)."""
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
        entry = stats.setdefault(row["session_id"], {"count": 0, "latest": None})
        entry["count"] += 1
        entry["latest"] = dict(row)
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
    session_id: str, created_at: str, pointer: str, text: str, message_count: Optional[int] = None
) -> dict[str, Any]:
    with connection.connect_history() as conn:
        cursor = conn.execute(
            "INSERT INTO handovers (session_id, created_at, pointer, text, message_count) VALUES (?, ?, ?, ?, ?)",
            (session_id, created_at, pointer, text, message_count),
        )
        return dict(conn.execute("SELECT * FROM handovers WHERE id = ?", (cursor.lastrowid,)).fetchone())


def count_handovers(session_id: str) -> int:
    with connection.connect_history() as conn:
        return conn.execute("SELECT COUNT(*) FROM handovers WHERE session_id = ?", (session_id,)).fetchone()[0]


# A handover with its issue: `open` is true until its issue is resolved (a handover with no issue is open),
# which is what keeps a session Handed over. The issue's title and status ride along for the card.
_HANDOVER_SELECT = (
    "SELECT h.*, i.title AS issue_title, i.status AS issue_status,"
    " (h.issue_id IS NULL OR i.status != 'closed') AS open"
    " FROM handovers h LEFT JOIN flagged_issues i ON i.id = h.issue_id"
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


def latest_handover_of_issue(issue_id: int) -> Optional[dict[str, Any]]:
    """The newest handover written for an issue (by any session that carried it)."""
    with connection.connect_history() as conn:
        row = conn.execute(
            f"{_HANDOVER_SELECT} WHERE h.issue_id = ? ORDER BY h.created_at DESC, h.id DESC LIMIT 1", (issue_id,)
        ).fetchone()
    return _handover(row) if row is not None else None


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


def create_issue(
    kind: str, title: str, description: str, repo: str, created_at: str, issue_url: str = ""
) -> dict[str, Any]:
    with connection.connect_history() as conn:
        cursor = conn.execute(
            "INSERT INTO flagged_issues (kind, title, description, repo, status, created_at, updated_at, issue_url)"
            " VALUES (?, ?, ?, ?, 'open', ?, ?, ?)",
            (kind, title, description, repo, created_at, created_at, issue_url),
        )
        return dict(conn.execute("SELECT * FROM flagged_issues WHERE id = ?", (cursor.lastrowid,)).fetchone())


def get_issue(issue_id: int) -> Optional[dict[str, Any]]:
    with connection.connect_history() as conn:
        return _dict(conn.execute("SELECT * FROM flagged_issues WHERE id = ?", (issue_id,)).fetchone())


def update_issue(
    issue_id: int, updated_at: str, status: Optional[str], issue_url: Optional[str], repo: Optional[str] = None
) -> None:
    with connection.connect_history() as conn:
        conn.execute(
            "UPDATE flagged_issues SET updated_at = ?, status = COALESCE(?, status),"
            " issue_url = COALESCE(?, issue_url), repo = COALESCE(?, repo) WHERE id = ?",
            (updated_at, status, issue_url, repo, issue_id),
        )


def add_portal_start(issue_id: int, portal_id: str) -> None:
    """Remember the portal session started for an issue, until its Claude session id is known."""
    with connection.connect_history() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO issue_portal_starts (issue_id, portal_id) VALUES (?, ?)", (issue_id, portal_id)
        )


def portal_starts() -> list[tuple[int, str]]:
    with connection.connect_history() as conn:
        rows = conn.execute("SELECT issue_id, portal_id FROM issue_portal_starts").fetchall()
    return [(row["issue_id"], row["portal_id"]) for row in rows]


def clear_portal_start(issue_id: int, portal_id: str) -> None:
    with connection.connect_history() as conn:
        conn.execute("DELETE FROM issue_portal_starts WHERE issue_id = ? AND portal_id = ?", (issue_id, portal_id))


# A bookmark that was never written to a repo is only a flag on a card (FlagIssue board, states 2 and 4): it is
# counted and linked like any flag, but it is not an issue, so the Issues list leaves it out.
_ONLY_A_FLAG = "kind = 'bookmark' AND status = 'open' AND issue_url = ''"


def list_issues(status: Optional[str] = None, session_id: Optional[str] = None) -> list[dict[str, Any]]:
    """Issues newest first, optionally of one status or linked to one session. A card flag kept only as a
    bookmark is not an issue and is left out."""
    clauses, params = [f"NOT ({_ONLY_A_FLAG})"], []
    if status is not None:
        clauses.append("status = ?")
        params.append(status)
    if session_id is not None:
        clauses.append(
            "(id IN (SELECT issue_id FROM issue_sessions WHERE session_id = ?)"
            " OR id IN (SELECT issue_id FROM issue_events WHERE session_id = ?))"
        )
        params.extend([session_id, session_id])
    where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT * FROM flagged_issues{where} ORDER BY created_at DESC, id DESC", params
        ).fetchall()
    return [dict(row) for row in rows]


def link_session(issue_id: int, session_id: str, role: str, linked_at: str) -> None:
    """Link a session to an issue. Linking again keeps the first link (and its role)."""
    with connection.connect_history() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO issue_sessions (issue_id, session_id, role, linked_at) VALUES (?, ?, ?, ?)",
            (issue_id, session_id, role, linked_at),
        )


def issue_links(issue_ids: list[int]) -> dict[int, list[dict[str, Any]]]:
    """The session links of each issue id, oldest first."""
    if not issue_ids:
        return {}
    marks = ",".join("?" * len(issue_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT * FROM issue_sessions WHERE issue_id IN ({marks}) ORDER BY linked_at ASC, rowid ASC",
            issue_ids,
        ).fetchall()
    links: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        links.setdefault(row["issue_id"], []).append(dict(row))
    return links


# ---- Issue events: the trace of a handover issue (and the resolve and reopen of any issue) ----

# Given the issue row and its events after a write (oldest first), the status to store.
StatusOf = Callable[[dict[str, Any], list[dict[str, Any]]], str]


def _events_of(conn: sqlite3.Connection, issue_id: int) -> list[dict[str, Any]]:
    rows = conn.execute("SELECT * FROM issue_events WHERE issue_id = ? ORDER BY id ASC", (issue_id,)).fetchall()
    return [dict(row) for row in rows]


def _insert_event(
    conn: sqlite3.Connection, issue_id: int, kind: str, how: str, session_id: Optional[str],
    session_title: str, pointer: str, created_at: str,
) -> int:
    cursor = conn.execute(
        "INSERT INTO issue_events (issue_id, kind, how, session_id, session_title, pointer, created_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?)",
        (issue_id, kind, how, session_id, session_title, pointer, created_at),
    )
    return cursor.lastrowid


def _restate(conn: sqlite3.Connection, issue_id: int, created_at: str, status_of: StatusOf) -> str:
    """Store the status the issue's events give. The caller's transaction holds the write."""
    issue = dict(conn.execute("SELECT * FROM flagged_issues WHERE id = ?", (issue_id,)).fetchone())
    status = status_of(issue, _events_of(conn, issue_id))
    conn.execute("UPDATE flagged_issues SET status = ?, updated_at = ? WHERE id = ?", (status, created_at, issue_id))
    return status


def create_handover_issue(
    title: str, description: str, repo: str, created_at: str, handover_id: int, session_id: str,
    session_title: str, pointer: str,
) -> dict[str, Any]:
    """The issue a handover creates, its first event and the handover's link to it, in one transaction."""
    with connection.connect_history() as conn:
        cursor = conn.execute(
            "INSERT INTO flagged_issues (kind, title, description, repo, status, created_at, updated_at, issue_url)"
            " VALUES ('issue', ?, ?, ?, 'handed-over', ?, ?, '')",
            (title, description, repo, created_at, created_at),
        )
        issue_id = cursor.lastrowid
        _insert_event(conn, issue_id, "handover_written", "ledger", session_id, session_title, pointer, created_at)
        conn.execute("UPDATE handovers SET issue_id = ? WHERE id = ?", (issue_id, handover_id))
        return dict(conn.execute("SELECT * FROM flagged_issues WHERE id = ?", (issue_id,)).fetchone())


def add_event(
    issue_id: int, kind: str, how: str, session_id: Optional[str], session_title: str, pointer: str,
    created_at: str, status_of: StatusOf, handover_id: Optional[int] = None,
) -> dict[str, Any]:
    """Append an event, link a handover to the issue when `handover_id` is given, and store the status the
    events now give, in one transaction. Returns the issue row."""
    with connection.connect_history() as conn:
        _insert_event(conn, issue_id, kind, how, session_id, session_title, pointer, created_at)
        if handover_id is not None:
            conn.execute("UPDATE handovers SET issue_id = ? WHERE id = ?", (issue_id, handover_id))
        _restate(conn, issue_id, created_at, status_of)
        return dict(conn.execute("SELECT * FROM flagged_issues WHERE id = ?", (issue_id,)).fetchone())


def delete_event(issue_id: int, event_id: int, updated_at: str, status_of: StatusOf) -> bool:
    """Delete one event of the issue and re-derive its status. False when the issue has no such event."""
    with connection.connect_history() as conn:
        deleted = conn.execute(
            "DELETE FROM issue_events WHERE id = ? AND issue_id = ?", (event_id, issue_id)
        ).rowcount
        if deleted:
            _restate(conn, issue_id, updated_at, status_of)
    return bool(deleted)


def list_events(issue_ids: list[int]) -> dict[int, list[dict[str, Any]]]:
    """The events of each issue id, oldest first (ids with none are left out)."""
    if not issue_ids:
        return {}
    marks = ",".join("?" * len(issue_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT * FROM issue_events WHERE issue_id IN ({marks}) ORDER BY id ASC", issue_ids
        ).fetchall()
    events: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        events.setdefault(row["issue_id"], []).append(dict(row))
    return events


_IS_HANDOVER_ISSUE = (
    "EXISTS (SELECT 1 FROM issue_events w WHERE w.issue_id = e.issue_id AND w.kind = 'handover_written')"
)


def unresolved_handover_issue_of(session_id: str) -> Optional[int]:
    """The id of the unresolved handover issue a session belongs to (it wrote a handover for it, or carries
    it), the newest such event first. None when it belongs to none."""
    with connection.connect_history() as conn:
        row = conn.execute(
            "SELECT e.issue_id FROM issue_events e JOIN flagged_issues i ON i.id = e.issue_id"
            " WHERE e.session_id = ? AND i.status != 'closed' AND e.kind IN ('handover_written', 'resumed', 'linked')"
            f" AND {_IS_HANDOVER_ISSUE} ORDER BY e.id DESC LIMIT 1",
            (session_id,),
        ).fetchone()
    return row["issue_id"] if row is not None else None


def handover_issues_of(session_ids: list[str]) -> dict[str, dict[str, Any]]:
    """Per session id, the unresolved handover issue it wrote a handover for or carries, as
    `{id, title, status, role}` (`role` is `origin` or `carrier`). The newest event wins."""
    if not session_ids:
        return {}
    marks = ",".join("?" * len(session_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            "SELECT e.session_id, e.kind, i.id AS issue_id, i.title, i.status FROM issue_events e"
            " JOIN flagged_issues i ON i.id = e.issue_id"
            f" WHERE e.session_id IN ({marks}) AND i.status != 'closed'"
            f" AND e.kind IN ('handover_written', 'resumed', 'linked') AND {_IS_HANDOVER_ISSUE}"
            " ORDER BY e.id ASC",
            session_ids,
        ).fetchall()
    return {
        row["session_id"]: {
            "id": row["issue_id"], "title": row["title"], "status": row["status"],
            "role": "origin" if row["kind"] == "handover_written" else "carrier",
        }
        for row in rows
    }


# Each source selects one `session_id` row per counted flag. A flag counts while it exists, whether
# or not its issue is resolved.
_FLAG_SOURCES = ("SELECT session_id FROM message_flags", "SELECT session_id FROM checkpoint_flags")

# An open linked issue counts unless a flag of the same session points at it: that issue was made
# from the flag, so the flag already counts it.
_OPEN_ISSUE_SOURCE = (
    "SELECT s.session_id FROM issue_sessions s JOIN flagged_issues i ON i.id = s.issue_id"
    " WHERE i.status != 'closed' AND NOT EXISTS ("
    "SELECT 1 FROM message_flags f WHERE f.issue_id = s.issue_id AND f.session_id = s.session_id"
    " UNION ALL SELECT 1 FROM checkpoint_flags c WHERE c.issue_id = s.issue_id AND c.session_id = s.session_id)"
)


def open_flag_counts(session_ids: list[str]) -> dict[str, int]:
    """Per session id, its flag count: message flags, plus open linked issues no flag points at.

    Ids with none are left out. The Timeline, the sessions list and the progress report all read this.
    """
    if not session_ids:
        return {}
    marks = ",".join("?" * len(session_ids))
    union = " UNION ALL ".join((*_FLAG_SOURCES, _OPEN_ISSUE_SOURCE))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT session_id, COUNT(*) AS n FROM ({union}) WHERE session_id IN ({marks}) GROUP BY session_id",
            session_ids,
        ).fetchall()
    return {row["session_id"]: row["n"] for row in rows}


# The issue a session's card names: the newest one a message or checkpoint flag of the session is evidence for, or that
# the session found. A flag keeps naming its issue once resolved (like the flag count); a found link to a
# resolved issue or a bookmark row is not named.
_LATEST_ISSUE_SOURCES = (
    "SELECT f.session_id, i.id AS issue_id, i.title, i.status, f.updated_at AS at FROM message_flags f"
    " JOIN flagged_issues i ON i.id = f.issue_id",
    "SELECT f.session_id, i.id AS issue_id, i.title, i.status, f.updated_at AS at FROM checkpoint_flags f"
    " JOIN flagged_issues i ON i.id = f.issue_id",
    "SELECT s.session_id, i.id AS issue_id, i.title, i.status, s.linked_at AS at FROM issue_sessions s"
    " JOIN flagged_issues i ON i.id = s.issue_id"
    " WHERE s.role = 'found' AND i.kind != 'bookmark' AND i.status != 'closed'",
)


def latest_issues(session_ids: list[str]) -> dict[str, dict[str, Any]]:
    """Per session id, its newest named issue as `{id, title, status}`. Ids with none are left out."""
    if not session_ids:
        return {}
    marks = ",".join("?" * len(session_ids))
    union = " UNION ALL ".join(_LATEST_ISSUE_SOURCES)
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT session_id, issue_id, title, status FROM ({union}) WHERE session_id IN ({marks}) ORDER BY at ASC, issue_id ASC",
            session_ids,
        ).fetchall()
    return {
        row["session_id"]: {"id": row["issue_id"], "title": row["title"], "status": row["status"]} for row in rows
    }


def purge_session(session_id: str) -> dict[str, int]:
    """Delete one session's log rows: its checkpoints, handovers, last handover failure, issue
    links and pending portal starts (where the id is the portal session's).

    The flagged issues themselves stay; only their link to this session goes. Message flags and checkpoint
    flags and notes, and the events of handover issues, are kept on purpose: they are evidence and
    history that outlive the session.
    Returns the rows deleted per table.
    """
    deleted: dict[str, int] = {}
    with connection.connect_history() as conn:
        for table in ("checkpoints", "handovers", "handover_failures", "issue_sessions"):
            deleted[table] = conn.execute(f"DELETE FROM {table} WHERE session_id = ?", (session_id,)).rowcount
        deleted["issue_portal_starts"] = conn.execute(
            "DELETE FROM issue_portal_starts WHERE portal_id = ?", (session_id,)
        ).rowcount
    return deleted
