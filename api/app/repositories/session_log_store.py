"""The session log in `history.db`: checkpoints, handovers, flagged issues and their session links.

Plain SQL, dicts out. Rules (valid kinds, known sessions) live in the service.
"""

from __future__ import annotations

import sqlite3
from typing import Any, Optional

from app.repositories.db import connection

CHECKPOINT_SOURCES = ("ledger", "session")
CHECKPOINT_STATES = ("ok", "failed")
ISSUE_KINDS = ("issue", "bookmark")
ISSUE_STATUSES = ("open", "started", "written", "closed")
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


def add_handover(session_id: str, created_at: str, pointer: str, text: str) -> dict[str, Any]:
    with connection.connect_history() as conn:
        cursor = conn.execute(
            "INSERT INTO handovers (session_id, created_at, pointer, text) VALUES (?, ?, ?, ?)",
            (session_id, created_at, pointer, text),
        )
        return dict(conn.execute("SELECT * FROM handovers WHERE id = ?", (cursor.lastrowid,)).fetchone())


def latest_handover(session_id: str) -> Optional[dict[str, Any]]:
    with connection.connect_history() as conn:
        return _dict(conn.execute(
            "SELECT * FROM handovers WHERE session_id = ? ORDER BY created_at DESC, id DESC LIMIT 1",
            (session_id,),
        ).fetchone())


def latest_handovers(session_ids: list[str]) -> dict[str, dict[str, Any]]:
    """The newest handover of each session id that has one."""
    if not session_ids:
        return {}
    marks = ",".join("?" * len(session_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT * FROM handovers WHERE session_id IN ({marks}) ORDER BY created_at ASC, id ASC",
            session_ids,
        ).fetchall()
    return {row["session_id"]: dict(row) for row in rows}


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


def list_issues(status: Optional[str] = None, session_id: Optional[str] = None) -> list[dict[str, Any]]:
    """Issues newest first, optionally of one status or linked to one session."""
    clauses, params = [], []
    if status is not None:
        clauses.append("status = ?")
        params.append(status)
    if session_id is not None:
        clauses.append("id IN (SELECT issue_id FROM issue_sessions WHERE session_id = ?)")
        params.append(session_id)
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


def open_flag_counts(session_ids: list[str]) -> dict[str, int]:
    """Per session id, the number of linked issues that are not closed (ids with none are left out)."""
    if not session_ids:
        return {}
    marks = ",".join("?" * len(session_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT s.session_id AS session_id, COUNT(*) AS n FROM issue_sessions s"
            f" JOIN flagged_issues i ON i.id = s.issue_id"
            f" WHERE i.status != 'closed' AND s.session_id IN ({marks}) GROUP BY s.session_id",
            session_ids,
        ).fetchall()
    return {row["session_id"]: row["n"] for row in rows}


def purge_session(session_id: str) -> dict[str, int]:
    """Delete one session's log rows: its checkpoints, handovers, last handover failure, issue
    links and pending portal starts (where the id is the portal session's).

    The flagged issues themselves stay; only their link to this session goes. Returns the rows
    deleted per table.
    """
    deleted: dict[str, int] = {}
    with connection.connect_history() as conn:
        for table in ("checkpoints", "handovers", "handover_failures", "issue_sessions"):
            deleted[table] = conn.execute(f"DELETE FROM {table} WHERE session_id = ?", (session_id,)).rowcount
        deleted["issue_portal_starts"] = conn.execute(
            "DELETE FROM issue_portal_starts WHERE portal_id = ?", (session_id,)
        ).rowcount
    return deleted
