"""The issues linked to follow-ups, in `history.db`. Plain SQL, dicts out.

The CHECKs and the unique index of the table are what refuses a bad or doubled row. A removed issue keeps its row
with `deleted_at` set, and is left out of a follow-up's list.
"""

from __future__ import annotations

import sqlite3
from typing import Any, Optional

from app.core.linked_issue import IssueRef
from app.repositories.db import connection, linked_issue_rows


def add(
    follow_up_id: int, ref: IssueRef, created_at: str, conn: Optional[sqlite3.Connection] = None
) -> dict[str, Any]:
    """Link an issue to a follow-up and return the new row. With `conn` it joins the caller's transaction. An
    issue already linked to it, or an unknown follow-up, raises `sqlite3.IntegrityError`."""
    if conn is None:
        with connection.connect_history() as own:
            return add(follow_up_id, ref, created_at, own)
    row_id = linked_issue_rows.insert(conn, follow_up_id, ref, created_at)
    return dict(conn.execute("SELECT * FROM follow_up_issues WHERE id = ?", (row_id,)).fetchone())


def list_by_follow_ups(follow_up_ids: list[int]) -> dict[int, list[dict[str, Any]]]:
    """The linked issues of each follow-up id that has any, in the order they were linked."""
    if not follow_up_ids:
        return {}
    marks = ",".join("?" * len(follow_up_ids))
    with connection.connect_history() as conn:
        rows = conn.execute(
            f"SELECT * FROM follow_up_issues WHERE follow_up_id IN ({marks}) AND deleted_at IS NULL ORDER BY id",
            follow_up_ids,
        ).fetchall()
    issues: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        issues.setdefault(row["follow_up_id"], []).append(dict(row))
    return issues
