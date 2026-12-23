"""SQLite connections and schemas for the snapshot (`ledger.db`) and the history store (`history.db`)."""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Callable, Generator, Optional

from app.repositories.db import paths


_BUSY_TIMEOUT_MS = 10_000

# The one list of issue statuses: the service check and the database CHECK are both built from it.
ISSUE_STATUSES = ("open", "handed-over", "resumed", "written", "closed")
_ISSUE_STATUS_CHECK = f"CHECK (status IN ({', '.join(repr(status) for status in ISSUE_STATUSES)}))"
_FLAGGED_ISSUES_COLUMNS = f"""(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    repo TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' {_ISSUE_STATUS_CHECK},
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    issue_url TEXT NOT NULL DEFAULT ''
)"""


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
        # SQLite ignores declared foreign keys unless each connection turns this on.
        conn.execute("PRAGMA foreign_keys = ON")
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
    """The session log: checkpoints, handovers (and the last failed attempt per session), flagged issues, their session links, message flags, checkpoint flags, notes and the events of handover issues.

    Only `history.db` gets these (they must outlive the snapshot), so `ledger.db` never runs this.
    """
    conn.execute(f"CREATE TABLE IF NOT EXISTS flagged_issues {_FLAGGED_ISSUES_COLUMNS}")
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
        CREATE TABLE IF NOT EXISTS issue_sessions (
            issue_id INTEGER NOT NULL,
            session_id TEXT NOT NULL,
            role TEXT NOT NULL,
            linked_at TEXT NOT NULL,
            PRIMARY KEY (issue_id, session_id)
        );
        CREATE INDEX IF NOT EXISTS issue_sessions_by_session ON issue_sessions (session_id);
        CREATE TABLE IF NOT EXISTS message_flags (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id     TEXT    NOT NULL,   -- no foreign key: the flag must outlive its session's rows
            entry_uuid     TEXT,               -- transcript entry uuid, the anchor; null when the entry has none
            block_position INTEGER NOT NULL DEFAULT 0 CHECK (block_position >= 0),  -- which message of that entry
            message_index  INTEGER NOT NULL CHECK (message_index >= 0),  -- a hint: position with tool activity included
            role           TEXT    NOT NULL CHECK (role IN ('user', 'assistant')),
            kind           TEXT    NOT NULL CHECK (kind IN ('text', 'tool_result')),
            message_at     TEXT,               -- the message's own time; null when the entry has none
            excerpt        TEXT    NOT NULL,   -- a point-in-time copy, capped, so evidence reads after deletion
            note           TEXT    NOT NULL DEFAULT '',
            evidence_note  TEXT    NOT NULL DEFAULT '',
            issue_id       INTEGER REFERENCES flagged_issues (id) ON DELETE RESTRICT,  -- null: bookmarked only
            created_at     TEXT    NOT NULL,
            updated_at     TEXT    NOT NULL,
            UNIQUE (session_id, message_index)
        ) STRICT;
        CREATE UNIQUE INDEX IF NOT EXISTS message_flags_by_anchor
            ON message_flags (session_id, entry_uuid, block_position) WHERE entry_uuid IS NOT NULL;
        CREATE INDEX IF NOT EXISTS message_flags_by_issue ON message_flags (issue_id);
        CREATE TABLE IF NOT EXISTS checkpoint_flags (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id    TEXT    NOT NULL,    -- no foreign key: the flag must outlive its session's rows
            checkpoint_id INTEGER,             -- null for the Started row; no foreign key: purge_session deletes checkpoints
            row_at        TEXT,                -- the row's time
            excerpt       TEXT    NOT NULL,    -- point-in-time copy of the row text, capped
            note          TEXT    NOT NULL DEFAULT '' CHECK (length(note) <= 140),
            evidence_note TEXT    NOT NULL DEFAULT '',
            issue_id      INTEGER REFERENCES flagged_issues (id) ON DELETE RESTRICT,
            created_at    TEXT    NOT NULL,
            updated_at    TEXT    NOT NULL
        ) STRICT;
        CREATE UNIQUE INDEX IF NOT EXISTS checkpoint_flags_by_checkpoint
            ON checkpoint_flags (session_id, checkpoint_id) WHERE checkpoint_id IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS checkpoint_flags_by_start
            ON checkpoint_flags (session_id) WHERE checkpoint_id IS NULL;
        CREATE INDEX IF NOT EXISTS checkpoint_flags_by_issue ON checkpoint_flags (issue_id);
        CREATE TABLE IF NOT EXISTS notes (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            kind        TEXT    NOT NULL CHECK (kind IN ('log', 'issue', 'thought')),
            text        TEXT    NOT NULL CHECK (length(trim(text)) > 0),
            session_id  TEXT,                  -- optional; no foreign key, a note outlives its session
            issue_id    INTEGER REFERENCES flagged_issues (id) ON DELETE RESTRICT,  -- the tagged issue; for kind 'issue', the issue it made
            next_action TEXT    NOT NULL DEFAULT '',
            remind_at   TEXT,                  -- UTC time it becomes due; Snooze moves it; null: no reminder
            done_at     TEXT,                  -- set by Done; null while the reminder is live
            created_at  TEXT    NOT NULL,
            updated_at  TEXT    NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS notes_by_session ON notes (session_id);
        CREATE INDEX IF NOT EXISTS notes_by_issue ON notes (issue_id);
        CREATE INDEX IF NOT EXISTS notes_by_remind ON notes (remind_at) WHERE done_at IS NULL;
        -- What happened to a handover issue (and the resolve/reopen of any issue). Immutable rows; only Remove link
        -- deletes one. Also the source of the Handover evidence items.
        CREATE TABLE IF NOT EXISTS issue_events (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            issue_id      INTEGER NOT NULL REFERENCES flagged_issues (id) ON DELETE RESTRICT,
            kind          TEXT    NOT NULL CHECK (kind IN ('handover_written', 'resumed', 'linked', 'resolved', 'reopened')),
            how           TEXT    NOT NULL CHECK (how IN ('ledger', 'session_id', 'prompt', 'hand', 'you')),
            session_id    TEXT,                          -- no foreign key: the event must outlive the session
            session_title TEXT    NOT NULL DEFAULT '',   -- point in time: reads after the session is deleted
            pointer       TEXT    NOT NULL DEFAULT '',   -- handover file name, point in time (handovers rows are purged)
            created_at    TEXT    NOT NULL,              -- UTC isoformat, like the other log tables
            CHECK ((kind IN ('resolved', 'reopened')) = (session_id IS NULL))
        ) STRICT;
        CREATE INDEX IF NOT EXISTS issue_events_by_issue ON issue_events (issue_id, id);
        CREATE INDEX IF NOT EXISTS issue_events_by_session ON issue_events (session_id) WHERE session_id IS NOT NULL;
        """
    )
    # Columns added to `handovers` after it shipped: the issue a handover created or joined (null: none yet, or
    # the issue failed, or the handover predates issues) and the session's message count when it was written (a
    # point-in-time fact, null on older rows). A second run changes nothing.
    for ddl in (
        "ALTER TABLE handovers ADD COLUMN issue_id INTEGER REFERENCES flagged_issues (id) ON DELETE RESTRICT",
        "ALTER TABLE handovers ADD COLUMN message_count INTEGER",
    ):
        try:
            conn.execute(ddl)
        except sqlite3.OperationalError as err:
            if "duplicate column name" not in str(err):
                raise  # a locked database or a missing table is a real failure
    conn.execute("CREATE INDEX IF NOT EXISTS handovers_by_issue ON handovers (issue_id)")
    conn.execute("DROP TABLE IF EXISTS issue_portal_starts")  # left by the removed "Start a session" action
    _add_issue_status_check(conn)


def _lacks_status_check(conn: sqlite3.Connection) -> bool:
    row = conn.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'flagged_issues'").fetchone()
    return _ISSUE_STATUS_CHECK not in row[0]


def _add_issue_status_check(conn: sqlite3.Connection) -> None:
    """Give an older store's `flagged_issues` the status CHECK. All or nothing; a second run changes nothing."""
    if not _lacks_status_check(conn):
        return
    # SQLite ignores the foreign key setting inside a transaction, so it is changed only outside one.
    conn.commit()
    conn.execute("PRAGMA foreign_keys = OFF")
    try:
        conn.execute("BEGIN IMMEDIATE")
        if _lacks_status_check(conn):  # another connection may have upgraded while this one waited
            _rebuild_flagged_issues(conn)
        conn.commit()
    finally:
        conn.rollback()  # does nothing after the commit
        conn.execute("PRAGMA foreign_keys = ON")


def _rebuild_flagged_issues(conn: sqlite3.Connection) -> None:
    """SQLite cannot add a constraint to a table, so copy it into a new one. A status outside the list
    (`started`, from the removed "Start a session" action) becomes `open`. The caller holds the transaction,
    so this runs statement by statement: `executescript` would commit it."""
    sequence = conn.execute("SELECT seq FROM sqlite_sequence WHERE name = 'flagged_issues'").fetchone()
    conn.execute(f"CREATE TABLE flagged_issues_new {_FLAGGED_ISSUES_COLUMNS}")
    marks = ",".join("?" * len(ISSUE_STATUSES))
    conn.execute(
        "INSERT INTO flagged_issues_new"
        " (id, kind, title, description, repo, status, created_at, updated_at, issue_url)"
        " SELECT id, kind, title, description, repo,"
        f" CASE WHEN status IN ({marks}) THEN status ELSE 'open' END,"
        " created_at, updated_at, issue_url FROM flagged_issues",
        ISSUE_STATUSES,
    )
    conn.execute("DROP TABLE flagged_issues")
    conn.execute("ALTER TABLE flagged_issues_new RENAME TO flagged_issues")
    if sequence is not None:
        # A deleted issue's number must stay used. Delete and insert, because no row exists when nothing was copied.
        highest = conn.execute("SELECT COALESCE(MAX(id), 0) FROM flagged_issues").fetchone()[0]
        conn.execute("DELETE FROM sqlite_sequence WHERE name = 'flagged_issues'")
        conn.execute(
            "INSERT INTO sqlite_sequence (name, seq) VALUES ('flagged_issues', ?)", (max(sequence[0], highest),)
        )
    broken = [row for row in conn.execute("PRAGMA foreign_key_check") if row["parent"] == "flagged_issues"]
    if broken:
        raise sqlite3.IntegrityError(
            f"cannot add the issue status check: {len(broken)} row(s) refer to a missing issue,"
            f" first in table {broken[0]['table']}"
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
            start_folder TEXT NOT NULL DEFAULT '',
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
    try:
        conn.execute("ALTER TABLE transcripts ADD COLUMN start_folder TEXT NOT NULL DEFAULT ''")
    except sqlite3.OperationalError as err:
        # Only "already there" is expected; a locked or damaged database must not be hidden.
        if "duplicate column name" not in str(err):
            raise
