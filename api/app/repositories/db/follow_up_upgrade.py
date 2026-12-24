"""Turns a history store that holds issues into one that holds follow-ups (design D6 of `follow-ups-data-model`).

The older table shapes live here and nowhere else. The whole upgrade is one transaction, so it completes or
changes nothing, and a copy of the store is saved next to it first. A store without `flagged_issues` is new or
already upgraded, and nothing happens to it.
"""

from __future__ import annotations

import filecmp
import heapq
import itertools
import logging
import os
import sqlite3
import uuid
from pathlib import Path
from typing import Any, Callable, Iterator, Optional

from app.core.log_context import log_event

logger = logging.getLogger(__name__)

COPY_SUFFIX = ".before-follow-ups"
TITLE_CHARS = 80  # a title made from a flag's text is its first line, cut here
_SESSION_TITLE_CHARS = 60
_RESUME_PREFIX = "Resume: "  # how the title of a handover issue started

# The session log as it was before follow-ups. An older store may lack a table or a column that came later, so
# the upgrade creates what is missing before it reads.
OLDER_SCHEMA = (
    """CREATE TABLE IF NOT EXISTS flagged_issues (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        repo TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        issue_url TEXT NOT NULL DEFAULT ''
    )""",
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
    """CREATE TABLE IF NOT EXISTS handovers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        pointer TEXT NOT NULL DEFAULT '',
        text TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS handover_failures (
        session_id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        error TEXT NOT NULL DEFAULT ''
    )""",
    """CREATE TABLE IF NOT EXISTS issue_sessions (
        issue_id INTEGER NOT NULL,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        linked_at TEXT NOT NULL,
        PRIMARY KEY (issue_id, session_id)
    )""",
    """CREATE TABLE IF NOT EXISTS message_flags (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id     TEXT    NOT NULL,
        entry_uuid     TEXT,
        block_position INTEGER NOT NULL DEFAULT 0 CHECK (block_position >= 0),
        message_index  INTEGER NOT NULL CHECK (message_index >= 0),
        role           TEXT    NOT NULL CHECK (role IN ('user', 'assistant')),
        kind           TEXT    NOT NULL CHECK (kind IN ('text', 'tool_result')),
        message_at     TEXT,
        excerpt        TEXT    NOT NULL,
        note           TEXT    NOT NULL DEFAULT '',
        evidence_note  TEXT    NOT NULL DEFAULT '',
        issue_id       INTEGER REFERENCES flagged_issues (id) ON DELETE RESTRICT,
        created_at     TEXT    NOT NULL,
        updated_at     TEXT    NOT NULL,
        UNIQUE (session_id, message_index)
    ) STRICT""",
    """CREATE TABLE IF NOT EXISTS checkpoint_flags (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id    TEXT    NOT NULL,
        checkpoint_id INTEGER,
        row_at        TEXT,
        excerpt       TEXT    NOT NULL,
        note          TEXT    NOT NULL DEFAULT '' CHECK (length(note) <= 140),
        evidence_note TEXT    NOT NULL DEFAULT '',
        issue_id      INTEGER REFERENCES flagged_issues (id) ON DELETE RESTRICT,
        created_at    TEXT    NOT NULL,
        updated_at    TEXT    NOT NULL
    ) STRICT""",
    """CREATE TABLE IF NOT EXISTS notes (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        kind        TEXT    NOT NULL CHECK (kind IN ('log', 'issue', 'thought')),
        text        TEXT    NOT NULL CHECK (length(trim(text)) > 0),
        session_id  TEXT,
        issue_id    INTEGER REFERENCES flagged_issues (id) ON DELETE RESTRICT,
        next_action TEXT    NOT NULL DEFAULT '',
        remind_at   TEXT,
        done_at     TEXT,
        created_at  TEXT    NOT NULL,
        updated_at  TEXT    NOT NULL
    ) STRICT""",
    """CREATE TABLE IF NOT EXISTS issue_events (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        issue_id      INTEGER NOT NULL REFERENCES flagged_issues (id) ON DELETE RESTRICT,
        kind          TEXT    NOT NULL CHECK (kind IN ('handover_written', 'resumed', 'linked', 'resolved', 'reopened')),
        how           TEXT    NOT NULL CHECK (how IN ('ledger', 'session_id', 'prompt', 'hand', 'you')),
        session_id    TEXT,
        session_title TEXT    NOT NULL DEFAULT '',
        pointer       TEXT    NOT NULL DEFAULT '',
        created_at    TEXT    NOT NULL,
        CHECK ((kind IN ('resolved', 'reopened')) = (session_id IS NULL))
    ) STRICT""",
)

# Columns added to `handovers` after it shipped.
OLDER_HANDOVER_COLUMNS = (
    ("issue_id", "INTEGER REFERENCES flagged_issues (id) ON DELETE RESTRICT"),
    ("message_count", "INTEGER"),
)

# The tables that are dropped and made again, children first, and the ones that do not come back.
_REBUILT = ("handovers", "message_flags", "checkpoint_flags", "notes")
_DROPPED = ("issue_events", "issue_sessions", "flagged_issues")

_OLDER_STATUSES = ("open", "handed-over", "resumed", "written", "closed")
_EVENT_NAMES = {
    "handover_written": "handover_written", "resumed": "picked_up", "linked": "linked",
    "resolved": "done", "reopened": "reopened",
}

CreateTables = Callable[[sqlite3.Connection], None]


def _has_table(conn: sqlite3.Connection, name: str) -> bool:
    return conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (name,)).fetchone() is not None


def _is_older(conn: sqlite3.Connection) -> bool:
    # `follow_ups` guards a store an older version opened again: it makes empty issue tables beside the new
    # ones, and rebuilding the flag tables from those would cut every flag from its follow-up.
    return _has_table(conn, "flagged_issues") and not _has_table(conn, "follow_ups")


def upgrade_if_older(conn: sqlite3.Connection, create_tables: CreateTables) -> None:
    """Upgrade an older store; do nothing to any other. `create_tables` makes the new tables, statement by
    statement, inside this transaction."""
    if not _is_older(conn):
        return
    # SQLite ignores the foreign key setting inside a transaction, so it is changed only outside one.
    conn.commit()
    try:
        conn.execute("PRAGMA foreign_keys = OFF")
        conn.execute("BEGIN IMMEDIATE")
        if _is_older(conn):  # another connection may have upgraded while this one waited
            _save_copy(conn)  # under the write lock, so two starts never both save one
            _upgrade(conn, create_tables)
        conn.commit()
    except (sqlite3.Error, OSError) as err:
        log_event(logger, logging.ERROR, "history.upgrade_failed",
                  "The history store could not be upgraded to follow-ups; it was left as it was",
                  error_type=type(err).__name__)
        raise
    finally:
        conn.rollback()  # does nothing after the commit
        conn.execute("PRAGMA foreign_keys = ON")


def _copy_names(store: Path) -> Iterator[Path]:
    """`<name>.before-follow-ups`, then `-2`, `-3` and so on."""
    first = store.with_name(store.name + COPY_SUFFIX)
    yield first
    for number in itertools.count(2):
        yield first.with_name(f"{first.name}-{number}")


def _save_copy(conn: sqlite3.Connection) -> None:
    """Copy the store beside itself, under the next free name, so a copy is never overwritten. When the newest
    copy already holds the same bytes, no other is kept: an upgrade that keeps failing runs at every open and
    would fill the disk. The copy is written under another name first, so a copy cut short is never mistaken
    for a whole one. The caller holds the write lock."""
    store = Path(next(row[2] for row in conn.execute("PRAGMA database_list") if row[1] == "main"))
    newest = None
    for copy in _copy_names(store):
        if not copy.exists():
            break
        newest = copy
    partial = store.with_name(f"{store.name}{COPY_SUFFIX}.{uuid.uuid4().hex}.partial")
    try:
        # A second connection, because one that is in a write transaction cannot be the source of a backup.
        source = sqlite3.connect(store)
        try:
            source.execute("PRAGMA query_only = ON")
            target = sqlite3.connect(partial)
            try:
                source.backup(target)
            finally:
                target.close()
        finally:
            source.close()
        if newest is None or not filecmp.cmp(newest, partial, shallow=False):
            os.replace(partial, copy)
    finally:
        partial.unlink(missing_ok=True)


def _rows(conn: sqlite3.Connection, table: str, order: str = "id") -> list[dict[str, Any]]:
    cursor = conn.execute(f"SELECT * FROM {table} ORDER BY {order}")
    names = [column[0] for column in cursor.description]
    return [dict(zip(names, row)) for row in cursor.fetchall()]


def _insert(conn: sqlite3.Connection, table: str, values: dict[str, Any]) -> int:
    columns = ", ".join(values)
    marks = ", ".join("?" * len(values))
    return conn.execute(f"INSERT INTO {table} ({columns}) VALUES ({marks})", list(values.values())).lastrowid


def _catch_up(conn: sqlite3.Connection) -> None:
    """Give an older store every older table and column, so the upgrade reads one shape."""
    for statement in OLDER_SCHEMA:
        conn.execute(statement)
    present = {row[1] for row in conn.execute("PRAGMA table_info(handovers)")}
    for name, ddl in OLDER_HANDOVER_COLUMNS:
        if name not in present:
            conn.execute(f"ALTER TABLE handovers ADD COLUMN {name} {ddl}")
    conn.execute("DROP TABLE IF EXISTS issue_portal_starts")  # left by the removed "Start a session" action


def _sessions(conn: sqlite3.Connection) -> dict[str, dict[str, str]]:
    """Each stored session's title and project, for the facts a follow-up and its events keep."""
    if not _has_table(conn, "transcripts"):
        return {}
    return {
        row[0]: {"title": row[1] or (row[2] or "")[:_SESSION_TITLE_CHARS], "project": row[3]}
        for row in conn.execute("SELECT session_id, title, first_prompt, project FROM transcripts")
    }


def _replayed(kind: str, events: list[dict[str, Any]]) -> str:
    """The status the events of a follow-up of `kind` give (design D3, as it was at the upgrade)."""
    status = "waiting"
    for event in events:
        if event["kind"] in ("handover_written", "reopened"):
            status = "waiting"
        elif event["kind"] in ("picked_up", "linked") and kind != "bookmark":
            status = "done" if kind == "handover" else "picked-up"
        elif event["kind"] == "done":
            status = "done"
    return status


def _event(kind: str, how: str, created_at: str, session_id: Optional[str] = None, session_title: str = "",
           pointer: str = "") -> dict[str, Any]:
    return {
        "kind": kind, "how": how, "session_id": session_id, "session_title": session_title, "pointer": pointer,
        "created_at": created_at,
    }


def _add_events(conn: sqlite3.Connection, follow_up_id: int, events: list[dict[str, Any]]) -> None:
    for event in events:
        _insert(conn, "follow_up_events", {"follow_up_id": follow_up_id, "action_id": uuid.uuid4().hex, **event})


def _joined(*texts: str) -> str:
    """The texts as one, leaving out empty ones and exact repeats."""
    kept: list[str] = []
    for text in (text.strip() for text in texts):
        if text and text not in kept:
            kept.append(text)
    return "\n\n".join(kept)


def _title_from(*texts: str) -> str:
    for text in texts:
        if text.strip():
            return text.strip().splitlines()[0].strip()[:TITLE_CHARS]
    return ""


def _issue_events(
    issue: dict[str, Any], kind: str, links: list[dict[str, Any]], events: list[dict[str, Any]],
    sessions: dict[str, dict[str, str]],
) -> list[dict[str, Any]]:
    """The events of an issue's follow-up: its session links and its own events, in time order."""
    linked = [
        _event(
            "flagged" if link["role"] == "found" else "linked", "you" if link["role"] == "found" else "hand",
            link["linked_at"], link["session_id"], sessions.get(link["session_id"], {}).get("title", ""),
        )
        for link in links
    ]
    own = [
        _event(_EVENT_NAMES[e["kind"]], e["how"], e["created_at"], e["session_id"], e["session_title"], e["pointer"])
        for e in events
    ]
    merged = list(heapq.merge(linked, own, key=lambda event: event["created_at"]))
    if kind != "handover" and not any(event["kind"] == "flagged" for event in merged):
        merged.insert(0, _event("flagged", "you", issue["created_at"]))
    return merged


def _issue_title(issue: dict[str, Any], kind: str) -> str:
    """The issue's title. A handover's loses the "Resume: " in front, because the kind says it."""
    title = issue["title"].removeprefix(_RESUME_PREFIX) if kind == "handover" else issue["title"]
    return title if title.strip() else f"Issue {issue['id']}"


def _issue_status(issue: dict[str, Any], kind: str, events: list[dict[str, Any]]) -> str:
    """The follow-up's status, adding the step that gives it when the events alone do not."""
    replayed = _replayed(kind, events)
    status = issue["status"]
    if status == "closed":
        wanted = "done"
    elif status not in _OLDER_STATUSES or kind == "bookmark" or (kind == "handover" and status == "handed-over"):
        wanted = "waiting"
    elif kind == "handover" and status == "resumed":
        wanted = "done"
    else:
        return replayed
    if wanted != replayed:
        events.append(_event("done" if wanted == "done" else "reopened", "ledger", issue["updated_at"]))
    return wanted


def _convert_issues(
    conn: sqlite3.Connection, old: dict[str, list[dict[str, Any]]], sessions: dict[str, dict[str, str]]
) -> None:
    """One follow-up per issue, with the issue's number. An issue's only flag gives its notes to the
    follow-up (the flag's note is emptied); several flags keep their own."""
    links: dict[int, list[dict[str, Any]]] = {}
    for link in old["issue_sessions"]:
        links.setdefault(link["issue_id"], []).append(link)
    events: dict[int, list[dict[str, Any]]] = {}
    for event in old["issue_events"]:
        events.setdefault(event["issue_id"], []).append(event)
    flags: dict[int, list[dict[str, Any]]] = {}
    for flag in (*old["message_flags"], *old["checkpoint_flags"]):
        if flag["issue_id"] is not None:
            flags.setdefault(flag["issue_id"], []).append(flag)

    for issue in old["flagged_issues"]:
        own = events.get(issue["id"], [])
        if any(event["kind"] == "handover_written" for event in own):
            kind = "handover"
        else:
            kind = "bookmark" if issue["kind"] == "bookmark" else "fix-later"
        history = _issue_events(issue, kind, links.get(issue["id"], []), own, sessions)
        status = _issue_status(issue, kind, history)
        note = issue["description"]
        evidence = flags.get(issue["id"], [])
        if len(evidence) == 1:
            note = _joined(note, evidence[0]["note"], evidence[0]["evidence_note"])
            evidence[0]["note"] = evidence[0]["evidence_note"] = ""
        _insert(conn, "follow_ups", {
            "id": issue["id"], "kind": kind, "title": _issue_title(issue, kind),
            "note": note, "project": issue["repo"], "status": status, "issue_url": issue["issue_url"],
            "created_at": issue["created_at"], "updated_at": issue["updated_at"],
        })
        _add_events(conn, issue["id"], history)


def _set_sequence(conn: sqlite3.Connection, table: str, older: Optional[int]) -> None:
    """Keep a deleted row's number used: the next id is above `older`, the older table's highest ever."""
    if older is None:
        return
    highest = conn.execute(f"SELECT COALESCE(MAX(id), 0) FROM {table}").fetchone()[0]
    # Delete and insert, because no row exists when nothing was copied.
    conn.execute("DELETE FROM sqlite_sequence WHERE name = ?", (table,))
    conn.execute("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)", (table, max(older, highest)))


def _new_follow_up(
    conn: sqlite3.Connection, kind: str, title: str, note: str, session: dict[str, str], created_at: str,
    event: dict[str, Any],
) -> int:
    follow_up_id = _insert(conn, "follow_ups", {
        "kind": kind, "title": title, "note": note, "project": session.get("project", ""),
        "created_at": created_at, "updated_at": created_at,
    })
    _add_events(conn, follow_up_id, [event])
    return follow_up_id


def _convert_bare_flags(
    conn: sqlite3.Connection, old: dict[str, list[dict[str, Any]]], sessions: dict[str, dict[str, str]]
) -> None:
    """A Waiting bookmark for each flag with no issue."""
    bare = [f for f in (*old["message_flags"], *old["checkpoint_flags"]) if f["issue_id"] is None]
    for flag in sorted(bare, key=lambda f: f["created_at"]):
        session = sessions.get(flag["session_id"], {})
        note = _joined(flag["note"], flag["evidence_note"])
        flag["issue_id"] = _new_follow_up(
            conn, "bookmark", _title_from(flag["note"], flag["excerpt"]) or "Bookmark", note, session,
            flag["created_at"],
            _event("flagged", "you", flag["created_at"], flag["session_id"], session.get("title", "")),
        )
        flag["note"] = flag["evidence_note"] = ""


def _convert_bare_handovers(
    conn: sqlite3.Connection, handovers: list[dict[str, Any]], sessions: dict[str, dict[str, str]]
) -> None:
    """A Waiting handover follow-up for each session's latest handover when it has no issue."""
    latest = {h["session_id"]: h for h in sorted(handovers, key=lambda h: (h["created_at"], h["id"]))}
    for handover in sorted(latest.values(), key=lambda h: (h["created_at"], h["id"])):
        if handover["issue_id"] is not None:
            continue
        session = sessions.get(handover["session_id"], {})
        title = session.get("title") or handover["session_id"]
        handover["issue_id"] = _new_follow_up(
            conn, "handover", title, "", session, handover["created_at"],
            _event("handover_written", "ledger", handover["created_at"], handover["session_id"], title,
                   handover["pointer"]),
        )


def _warn_of_orphans(old: dict[str, list[dict[str, Any]]]) -> None:
    """A link or event of an issue that is gone has no follow-up to go to. It is dropped, so say how many; the
    copy of the store keeps them."""
    issue_ids = {issue["id"] for issue in old["flagged_issues"]}
    links = sum(1 for link in old["issue_sessions"] if link["issue_id"] not in issue_ids)
    events = sum(1 for event in old["issue_events"] if event["issue_id"] not in issue_ids)
    if links or events:
        log_event(logger, logging.WARNING, "history.upgrade_orphans_dropped",
                  "Links and events of issues that no longer exist were dropped", links=links, events=events)


def _upgrade(conn: sqlite3.Connection, create_tables: CreateTables) -> None:
    """The whole conversion, inside the caller's transaction."""
    _catch_up(conn)
    sequences = dict(conn.execute("SELECT name, seq FROM sqlite_sequence").fetchall())
    old = {table: _rows(conn, table) for table in (*_REBUILT, "flagged_issues", "issue_events")}
    old["issue_sessions"] = _rows(conn, "issue_sessions", "linked_at, rowid")
    sessions = _sessions(conn)
    _warn_of_orphans(old)
    for table in (*_REBUILT, *_DROPPED):
        conn.execute(f"DROP TABLE {table}")
    create_tables(conn)

    _convert_issues(conn, old, sessions)
    # Before any new follow-up, or one would take the number of a deleted issue.
    _set_sequence(conn, "follow_ups", sequences.get("flagged_issues"))
    _convert_bare_flags(conn, old, sessions)
    _convert_bare_handovers(conn, old["handovers"], sessions)

    for row in old["handovers"]:
        row["follow_up_id"] = row.pop("issue_id")
        _insert(conn, "handovers", row)
    for table in ("message_flags", "checkpoint_flags"):
        for flag in old[table]:
            flag["follow_up_id"] = flag.pop("issue_id")
            flag["note"] = _joined(flag["note"], flag.pop("evidence_note"))
            _insert(conn, table, flag)
    for note in old["notes"]:
        issue_id = note.pop("issue_id")
        was_issue = note["kind"] == "issue"
        if was_issue:  # an Issue note flagged its own issue; any other note was only tagged to one
            note["kind"] = "thought"
        note["follow_up_id"] = None if was_issue else issue_id
        note_id = _insert(conn, "notes", note)
        if was_issue and issue_id is not None:
            _insert(conn, "note_flags", {
                "note_id": note_id, "follow_up_id": issue_id, "created_at": note["created_at"],
            })
    for table in _REBUILT:
        _set_sequence(conn, table, sequences.get(table))

    broken = conn.execute("PRAGMA foreign_key_check").fetchall()
    if broken:
        raise sqlite3.IntegrityError(
            f"cannot upgrade to follow-ups: {len(broken)} row(s) refer to a missing issue,"
            f" first in table {broken[0][0]}"
        )
