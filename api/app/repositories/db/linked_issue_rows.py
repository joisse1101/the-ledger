"""The write of one linked issue inside a caller's transaction. The store and both upgrades use it, and it lives
here because `connection` imports the upgrades, so they cannot import the store."""

from __future__ import annotations

import sqlite3

from app.core.linked_issue import IssueRef, from_created_url


def insert(conn: sqlite3.Connection, follow_up_id: int, ref: IssueRef, created_at: str) -> int:
    """Returns the row's id. An issue already linked to the follow-up raises `sqlite3.IntegrityError`."""
    return conn.execute(
        "INSERT INTO follow_up_issues (follow_up_id, provider, host, repo_path, issue_number, created_at, updated_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?)",
        (follow_up_id, ref.provider, ref.host, ref.repo_path, ref.number, created_at, created_at),
    ).lastrowid


def keep_link(conn: sqlite3.Connection, follow_up_id: int, url: str, created_at: str) -> bool:
    """Keep an older follow-up's one link: as a linked issue, or else as text at the end of the note, so that no
    link is lost. False when it went to the note."""
    ref = from_created_url(url)
    if ref is not None:
        insert(conn, follow_up_id, ref, created_at)
        return True
    line = f"GitHub issue: {url}"
    conn.execute(
        "UPDATE follow_ups SET note = CASE WHEN note = '' THEN ? ELSE note || char(10, 10) || ? END WHERE id = ?",
        (line, line, follow_up_id),
    )
    return False
