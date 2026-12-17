"""SQLite connections and schemas for the snapshot (`ledger.db`) and the history store (`history.db`)."""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Callable, Generator, Optional

from app.repositories.db import paths


_BUSY_TIMEOUT_MS = 10_000


def session_id_filter(session_ids: Optional[list[str]]) -> tuple[str, list[str]]:
    """A ` WHERE session_id IN (...)` clause and its parameters; no clause when `session_ids` is None."""
    if session_ids is None:
        return "", []
    return f" WHERE session_id IN ({','.join('?' * len(session_ids))})", list(session_ids)


@contextmanager
def _connect_to(
    path: Path, ensure: Callable[[sqlite3.Connection], None]
) -> Generator[sqlite3.Connection, None, None]:
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, timeout=_BUSY_TIMEOUT_MS / 1000)
    conn.row_factory = sqlite3.Row
    try:
        # WAL lets the API's readers keep reading while a writer commits its
        # own table replacement; the timeout makes the rare remaining collision wait.
        conn.execute(f"PRAGMA busy_timeout = {_BUSY_TIMEOUT_MS}")
        conn.execute("PRAGMA journal_mode = WAL")
        ensure(conn)
        yield conn
        conn.commit()
    finally:
        conn.close()


@contextmanager
def connect() -> Generator[sqlite3.Connection, None, None]:
    with _connect_to(paths.db_path(), ensure_schema) as conn:
        yield conn


@contextmanager
def connect_history() -> Generator[sqlite3.Connection, None, None]:
    with _connect_to(paths.history_db_path(), _ensure_durable_schema) as conn:
        yield conn


def ensure_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT
        );
        CREATE TABLE IF NOT EXISTS projects (
            path TEXT PRIMARY KEY,
            trust_accepted INTEGER NOT NULL,
            last_session_id TEXT,
            last_version TEXT NOT NULL,
            last_cost REAL,
            last_start_time TEXT,
            last_duration_ms INTEGER,
            lines_added INTEGER,
            lines_removed INTEGER,
            mcp_servers TEXT NOT NULL
        );
        """
    )
    ensure_history_schema(conn)


def _ensure_durable_schema(conn: sqlite3.Connection) -> None:
    """Everything `history.db` holds: the shared transcript tables and the session log."""
    ensure_history_schema(conn)
    ensure_log_schema(conn)


def ensure_log_schema(conn: sqlite3.Connection) -> None:
    """The session log: checkpoints, handovers (and the last failed attempt per session), flagged issues, their session links and the portal sessions started for them.

    Only `history.db` gets these (they must outlive the snapshot), so `ledger.db` never runs this.
    """
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS checkpoints (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL,
            created_at TEXT NOT NULL,
            summary TEXT NOT NULL DEFAULT '',
            source TEXT NOT NULL DEFAULT 'ledger',
            state TEXT NOT NULL DEFAULT 'ok',
            through_line INTEGER,
            error TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS checkpoints_by_session ON checkpoints (session_id, created_at);
        CREATE TABLE IF NOT EXISTS handovers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL,
            created_at TEXT NOT NULL,
            pointer TEXT NOT NULL DEFAULT '',
            text TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS handovers_by_session ON handovers (session_id, created_at);
        CREATE TABLE IF NOT EXISTS handover_failures (
            session_id TEXT PRIMARY KEY,
            created_at TEXT NOT NULL,
            error TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS flagged_issues (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            kind TEXT NOT NULL,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            repo TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'open',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            issue_url TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS issue_sessions (
            issue_id INTEGER NOT NULL,
            session_id TEXT NOT NULL,
            role TEXT NOT NULL,
            linked_at TEXT NOT NULL,
            PRIMARY KEY (issue_id, session_id)
        );
        CREATE INDEX IF NOT EXISTS issue_sessions_by_session ON issue_sessions (session_id);
        CREATE TABLE IF NOT EXISTS issue_portal_starts (
            issue_id INTEGER NOT NULL,
            portal_id TEXT NOT NULL,
            PRIMARY KEY (issue_id, portal_id)
        );
        """
    )


def ensure_history_schema(conn: sqlite3.Connection) -> None:
    """`transcripts` and `subagents` table shapes shared by ledger.db (disposable) and history.db (durable)."""
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS transcripts (
            session_id TEXT PRIMARY KEY,
            path TEXT NOT NULL,
            cwd TEXT NOT NULL,
            version TEXT NOT NULL,
            git_branch TEXT NOT NULL,
            started_at TEXT,
            updated_at TEXT,
            message_count INTEGER NOT NULL,
            cost REAL NOT NULL,
            cost_source TEXT NOT NULL DEFAULT 'estimated',
            unpriced_models TEXT NOT NULL DEFAULT '[]',
            cost_state_flagged INTEGER NOT NULL DEFAULT 0,
            model TEXT NOT NULL DEFAULT '',
            used_openspec INTEGER NOT NULL DEFAULT 0,
            context INTEGER,
            project TEXT NOT NULL,
            worktree TEXT NOT NULL DEFAULT '',
            scratch TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL DEFAULT '',
            last_message TEXT NOT NULL DEFAULT '',
            first_prompt TEXT NOT NULL DEFAULT '',
            parent_session_id TEXT
        );
        CREATE TABLE IF NOT EXISTS subagents (
            session_id TEXT NOT NULL,
            agent_id TEXT NOT NULL,
            parent_agent_id TEXT,
            agent_type TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            model TEXT NOT NULL DEFAULT '',
            started_at TEXT,
            updated_at TEXT,
            message_count INTEGER NOT NULL DEFAULT 0,
            cost REAL NOT NULL DEFAULT 0,
            unpriced_models TEXT NOT NULL DEFAULT '[]',
            depth INTEGER,
            PRIMARY KEY (session_id, agent_id)
        );
        """
    )
    # history.db is never recreated, so a pre-existing file's table predates these
    # columns - add them in place. ledger.db's CREATE TABLE above already includes
    # them (that table is dropped and rebuilt every start), so this is a no-op
    # there beyond the harmless "duplicate column" error being swallowed.
    for ddl in (
        "ALTER TABLE transcripts ADD COLUMN cost_source TEXT NOT NULL DEFAULT 'estimated'",
        "ALTER TABLE transcripts ADD COLUMN unpriced_models TEXT NOT NULL DEFAULT '[]'",
        "ALTER TABLE transcripts ADD COLUMN cost_state_flagged INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE transcripts ADD COLUMN model TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE transcripts ADD COLUMN used_openspec INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE transcripts ADD COLUMN worktree TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE transcripts ADD COLUMN scratch TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE transcripts ADD COLUMN parent_session_id TEXT",
    ):
        try:
            conn.execute(ddl)
        except sqlite3.OperationalError:
            pass
