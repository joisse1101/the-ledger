"""Turns a history store whose follow-ups hold one issue link into one that holds linked issues (design D2 of
`linked-issues-store`).

The whole upgrade is one transaction, so it completes or changes nothing, and a copy of the store is saved next
to it first. A store whose `follow_ups` has no `issue_url` is new or already upgraded, and nothing happens to it.
"""

from __future__ import annotations

import logging
import sqlite3
from typing import Callable

from app.core.log_context import log_event
from app.repositories.db import linked_issue_rows, store_copy

logger = logging.getLogger(__name__)

COPY_SUFFIX = ".before-linked-issues"

CreateTables = Callable[[sqlite3.Connection], None]


def _is_older(conn: sqlite3.Connection) -> bool:
    return any(row[1] == "issue_url" for row in conn.execute("PRAGMA table_info(follow_ups)"))


def upgrade_if_older(conn: sqlite3.Connection, create_tables: CreateTables) -> None:
    """Upgrade an older store; do nothing to any other. `create_tables` makes the missing tables, statement by
    statement, inside this transaction."""
    if not _is_older(conn):
        return
    conn.commit()
    try:
        conn.execute("BEGIN IMMEDIATE")
        if not _is_older(conn):  # another connection upgraded while this one waited
            conn.commit()
            return
        store_copy.save_copy(conn, COPY_SUFFIX)  # under the write lock, so two starts never both save one
        unreadable = _upgrade(conn, create_tables)
        conn.commit()
    except (sqlite3.Error, OSError) as err:
        log_event(logger, logging.ERROR, "history.upgrade_failed",
                  "The history store could not be upgraded to linked issues; it was left as it was",
                  error_type=type(err).__name__)
        raise
    finally:
        conn.rollback()  # does nothing after the commit
    if unreadable:
        log_event(logger, logging.WARNING, "history.upgrade_links_unreadable",
                  "Issue links that could not be read were kept in the notes", links=unreadable)


def _upgrade(conn: sqlite3.Connection, create_tables: CreateTables) -> int:
    """The whole conversion, inside the caller's transaction; returns how many links went to a note."""
    create_tables(conn)
    # The store kept no time of linking, so the follow-up's last change stands in for it.
    links = conn.execute(
        "SELECT id, issue_url, updated_at FROM follow_ups WHERE issue_url <> '' ORDER BY id"
    ).fetchall()
    unreadable = sum(
        not linked_issue_rows.keep_link(conn, follow_up_id, url, updated_at)
        for follow_up_id, url, updated_at in links
    )
    conn.execute("ALTER TABLE follow_ups DROP COLUMN issue_url")
    # Only the table made here: a broken row that was already elsewhere must not block every start.
    broken = conn.execute("PRAGMA foreign_key_check(follow_up_issues)").fetchall()
    if broken:
        raise sqlite3.IntegrityError(
            f"cannot upgrade to linked issues: {len(broken)} linked issue(s) refer to a missing follow-up"
        )
    return unreadable
