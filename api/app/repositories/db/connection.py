"""SQLite connections and schemas for the snapshot (`ledger.db`) and the history store (`history.db`)."""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Callable, Generator, Optional

from app.repositories.db import follow_up_upgrade, linked_issue_upgrade, paths


_BUSY_TIMEOUT_MS = 10_000

# The one list of each: the database CHECKs are built from them and the stores re-export them.
FOLLOW_UP_KINDS = ("fix-later", "bookmark", "handover")
FOLLOW_UP_STATUSES = ("waiting", "picked-up", "done")
FOLLOW_UP_EVENT_KINDS = ("flagged", "handover_written", "picked_up", "linked", "dismissed", "done", "reopened")
ISSUE_PROVIDERS = ("github", "gitlab")
ISSUE_STATUSES = ("not-checked", "open", "closed", "not-planned")
ISSUE_CHECK_ERRORS = ("", "not-found", "no-cli", "unreachable", "failed")


def _one_of(values: tuple[str, ...]) -> str:
    return f"IN ({', '.join(repr(value) for value in values)})"


# The session log, one statement each: the upgrade of an older store runs them inside its own transaction,
# which `executescript` would commit.
_LOG_SCHEMA = (
    f"""CREATE TABLE IF NOT EXISTS follow_ups (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,   -- shown as FU-<id>; AUTOINCREMENT: a number is never reused
        kind       TEXT NOT NULL CHECK (kind {_one_of(FOLLOW_UP_KINDS)}),
        title      TEXT NOT NULL CHECK (length(trim(title)) > 0),
        note       TEXT NOT NULL DEFAULT '',
        project    TEXT NOT NULL DEFAULT '',            -- point in time: the project name when flagged
        status     TEXT NOT NULL DEFAULT 'waiting' CHECK (status {_one_of(FOLLOW_UP_STATUSES)}),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    ) STRICT""",
    f"""CREATE TABLE IF NOT EXISTS follow_up_issues (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,  -- also the order they were linked in
        follow_up_id INTEGER NOT NULL REFERENCES follow_ups (id) ON DELETE RESTRICT,
        provider     TEXT NOT NULL CHECK (provider {_one_of(ISSUE_PROVIDERS)}),
        host         TEXT NOT NULL CHECK (length(host) > 0),       -- lower case, with the port when it has one
        repo_path    TEXT NOT NULL CHECK (length(repo_path) > 0),  -- owner/repo, or a GitLab group path
        issue_number INTEGER NOT NULL CHECK (issue_number > 0),
        issue_status TEXT NOT NULL DEFAULT 'not-checked'
                     CHECK (issue_status {_one_of(ISSUE_STATUSES)}),  -- as last read
        issue_title  TEXT NOT NULL DEFAULT '',           -- as last read; empty until a check returned it
        check_error  TEXT NOT NULL DEFAULT ''
                     CHECK (check_error {_one_of(ISSUE_CHECK_ERRORS)}),  -- why the last check failed
        checked_at   TEXT,                               -- the last saved check, failed or not; null: never checked
        deleted_at   TEXT,                               -- set by Remove, cleared by its Undo
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL
    ) STRICT""",
    "CREATE UNIQUE INDEX IF NOT EXISTS follow_up_issues_once ON follow_up_issues"
    " (follow_up_id, provider, host, repo_path COLLATE NOCASE, issue_number) WHERE deleted_at IS NULL",
    "CREATE INDEX IF NOT EXISTS follow_up_issues_by_follow_up ON follow_up_issues (follow_up_id, id)",
    f"""CREATE TABLE IF NOT EXISTS follow_up_events (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        follow_up_id  INTEGER NOT NULL REFERENCES follow_ups (id) ON DELETE RESTRICT,
        action_id     TEXT NOT NULL,                    -- one user action or one detection; Undo takes back a whole action, Restore names it
        kind          TEXT NOT NULL CHECK (kind {_one_of(FOLLOW_UP_EVENT_KINDS)}),
        how           TEXT NOT NULL CHECK (how IN ('ledger', 'session_id', 'prompt', 'hand', 'you')),
        session_id    TEXT,                             -- no foreign key: the event outlives the session
        session_title TEXT NOT NULL DEFAULT '',         -- point in time: reads after the session is deleted
        pointer       TEXT NOT NULL DEFAULT '',         -- handover file name, point in time
        message_count INTEGER,                          -- the handover session's messages at a reopen, or at the undo that took the event back (Restore clears it); null: unknown
        undone_at     TEXT,                             -- set by Undo, cleared by Restore; an undone event does not count for the status
        created_at    TEXT NOT NULL,
        -- 1 only on the events the newest undo marked, while nothing else happened on the follow-up since
        is_restorable INTEGER NOT NULL DEFAULT 0 CHECK (is_restorable IN (0, 1)),
        CHECK (kind IN ('flagged', 'done', 'reopened') OR session_id IS NOT NULL)
    ) STRICT""",
    "CREATE INDEX IF NOT EXISTS follow_up_events_by_follow_up ON follow_up_events (follow_up_id, id)",
    "CREATE INDEX IF NOT EXISTS follow_up_events_by_session ON follow_up_events (session_id) WHERE session_id IS NOT NULL",
    "CREATE INDEX IF NOT EXISTS follow_up_events_by_action ON follow_up_events (action_id)",
    """CREATE TABLE IF NOT EXISTS checkpoints (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'ledger',
        state TEXT NOT NULL DEFAULT 'ok',
        through_line INTEGER,
        error TEXT NOT NULL DEFAULT ''
    )""",
    "CREATE INDEX IF NOT EXISTS checkpoints_by_session ON checkpoints (session_id, created_at)",
    # message_count is point in time, null when unknown. source says who wrote it: the Ledger's Claude run, or the
    # session itself (its count is filled after its turn). No comment in the SQL after follow_up_id: SQLite cannot
    # drop a column that follows one.
    """CREATE TABLE IF NOT EXISTS handovers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        pointer TEXT NOT NULL DEFAULT '',
        text TEXT NOT NULL,
        -- null: the follow-up could not be made, or a later handover of the session replaced it before the upgrade
        follow_up_id INTEGER REFERENCES follow_ups (id) ON DELETE RESTRICT,
        message_count INTEGER,
        source TEXT NOT NULL DEFAULT 'ledger' CHECK (source IN ('ledger', 'session'))
    ) STRICT""",
    "CREATE INDEX IF NOT EXISTS handovers_by_session ON handovers (session_id, created_at)",
    "CREATE INDEX IF NOT EXISTS handovers_by_follow_up ON handovers (follow_up_id)",
    """CREATE TABLE IF NOT EXISTS handover_failures (
        session_id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        error TEXT NOT NULL DEFAULT ''
    )""",
    """CREATE TABLE IF NOT EXISTS message_flags (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id     TEXT    NOT NULL,   -- no foreign key: the flag must outlive its session's rows
        entry_uuid     TEXT,               -- transcript entry uuid, the anchor; null when the entry has none
        block_position INTEGER NOT NULL DEFAULT 0 CHECK (block_position >= 0),  -- which message of that entry
        message_index  INTEGER NOT NULL CHECK (message_index >= 0),  -- a hint: position with tool activity included
        role           TEXT    NOT NULL CHECK (role IN ('user', 'assistant')),
        kind           TEXT    NOT NULL CHECK (kind IN ('text', 'tool_result')),
        message_at     TEXT,               -- the message's own time; null when the entry has none
        excerpt        TEXT    NOT NULL,   -- a point-in-time copy, capped, so evidence reads after deletion
        note           TEXT    NOT NULL DEFAULT '',  -- only on flags of an older issue with several flags
        follow_up_id   INTEGER NOT NULL REFERENCES follow_ups (id) ON DELETE RESTRICT,
        created_at     TEXT    NOT NULL,
        updated_at     TEXT    NOT NULL,
        UNIQUE (session_id, message_index)
    ) STRICT""",
    "CREATE UNIQUE INDEX IF NOT EXISTS message_flags_by_anchor"
    " ON message_flags (session_id, entry_uuid, block_position) WHERE entry_uuid IS NOT NULL",
    "CREATE INDEX IF NOT EXISTS message_flags_by_follow_up ON message_flags (follow_up_id)",
    """CREATE TABLE IF NOT EXISTS checkpoint_flags (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id    TEXT    NOT NULL,    -- no foreign key: the flag must outlive its session's rows
        checkpoint_id INTEGER,             -- null for the Started row; no foreign key: purge_session deletes checkpoints
        row_at        TEXT,                -- the row's time
        excerpt       TEXT    NOT NULL,    -- point-in-time copy of the row text, capped
        note          TEXT    NOT NULL DEFAULT '',  -- only on flags of an older issue with several flags
        follow_up_id  INTEGER NOT NULL REFERENCES follow_ups (id) ON DELETE RESTRICT,
        created_at    TEXT    NOT NULL,
        updated_at    TEXT    NOT NULL
    ) STRICT""",
    "CREATE UNIQUE INDEX IF NOT EXISTS checkpoint_flags_by_checkpoint"
    " ON checkpoint_flags (session_id, checkpoint_id) WHERE checkpoint_id IS NOT NULL",
    "CREATE UNIQUE INDEX IF NOT EXISTS checkpoint_flags_by_start"
    " ON checkpoint_flags (session_id) WHERE checkpoint_id IS NULL",
    "CREATE INDEX IF NOT EXISTS checkpoint_flags_by_follow_up ON checkpoint_flags (follow_up_id)",
    """CREATE TABLE IF NOT EXISTS notes (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        kind         TEXT    NOT NULL CHECK (kind IN ('log', 'thought')),
        text         TEXT    NOT NULL CHECK (length(trim(text)) > 0),
        session_id   TEXT,                  -- optional; no foreign key, a note outlives its session
        follow_up_id INTEGER REFERENCES follow_ups (id) ON DELETE RESTRICT,  -- tagged to an issue before the upgrade
        next_action  TEXT    NOT NULL DEFAULT '',
        remind_at    TEXT,                  -- UTC time it becomes due; Snooze moves it; null: no reminder
        done_at      TEXT,                  -- set by Done; null while the reminder is live
        created_at   TEXT    NOT NULL,
        updated_at   TEXT    NOT NULL
    ) STRICT""",
    "CREATE INDEX IF NOT EXISTS notes_by_session ON notes (session_id)",
    "CREATE INDEX IF NOT EXISTS notes_by_follow_up ON notes (follow_up_id)",
    "CREATE INDEX IF NOT EXISTS notes_by_remind ON notes (remind_at) WHERE done_at IS NULL",
    """CREATE TABLE IF NOT EXISTS note_flags (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        note_id      INTEGER NOT NULL UNIQUE REFERENCES notes (id) ON DELETE CASCADE,
        follow_up_id INTEGER NOT NULL REFERENCES follow_ups (id) ON DELETE RESTRICT,
        created_at   TEXT NOT NULL
    ) STRICT""",
    "CREATE INDEX IF NOT EXISTS note_flags_by_follow_up ON note_flags (follow_up_id)",
)


# The files each session edited. A read model of the transcripts (~/.claude/projects, subagents included) while
# they exist, and the only record once Claude Code prunes them. Only `history.db` has it.
_EDITED_FILES_SCHEMA = (
    """CREATE TABLE IF NOT EXISTS session_edited_files (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id     TEXT NOT NULL,      -- no foreign key: a refresh writes these before the backup writes the transcripts row
        path           TEXT NOT NULL,      -- inside the repo, with "/"
        last_edited_at TEXT,               -- null when the transcript line has no time
        UNIQUE (session_id, path)
    ) STRICT""",
    "CREATE INDEX IF NOT EXISTS session_edited_files_by_path ON session_edited_files (path)",
)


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
    """Everything `history.db` holds: the shared transcript tables, the session log and the edited files."""
    ensure_history_schema(conn)
    ensure_log_schema(conn)
    for statement in _EDITED_FILES_SCHEMA:
        conn.execute(statement)


def ensure_log_schema(conn: sqlite3.Connection) -> None:
    """The session log: checkpoints, handovers (and the last failed attempt per session), follow-ups and their
    events and linked issues, message flags, checkpoint flags, note flags and notes. An older store is upgraded
    first.

    Only `history.db` gets these (they must outlive the snapshot), so `ledger.db` never runs this.
    """
    follow_up_upgrade.upgrade_if_older(conn, _create_log_tables)
    # Before the plain creation, so that a failed upgrade leaves no table behind.
    linked_issue_upgrade.upgrade_if_older(conn, _create_log_tables)
    _create_log_tables(conn)
    # history.db is never recreated, so a store made before a column was added lacks it. An older event keeps the
    # default 0 (it cannot be restored), an older handover the default 'ledger'.
    _add_column(
        conn, "follow_up_events",
        "is_restorable INTEGER NOT NULL DEFAULT 0 CHECK (is_restorable IN (0, 1))",
    )
    _add_column(
        conn, "handovers",
        "source TEXT NOT NULL DEFAULT 'ledger' CHECK (source IN ('ledger', 'session'))",
    )


def _add_column(conn: sqlite3.Connection, table: str, definition: str) -> None:
    """Add a column to a table made before it. `table` and `definition` are constants of this module. Safe when
    two connections open the store at once."""
    try:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {definition}")
    except sqlite3.OperationalError as err:
        # Only "already there" is expected; a locked or damaged database must not be hidden.
        if "duplicate column name" not in str(err):
            raise


def _create_log_tables(conn: sqlite3.Connection) -> None:
    for statement in _LOG_SCHEMA:
        conn.execute(statement)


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
