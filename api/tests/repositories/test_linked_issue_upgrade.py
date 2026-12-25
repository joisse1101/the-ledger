"""The upgrade of a history.db whose follow-ups hold one issue link into linked issues."""

import json
import sqlite3
import threading

import pytest

from app.repositories.db import connection, linked_issue_rows, linked_issue_upgrade as upgrade, paths
from log_events import events

T0, T1 = "2026-12-01T10:00:00+00:00", "2026-12-02T10:00:00+00:00"
URL = "https://github.com/alice/mock-app/issues/4"

# `follow_ups` as it was made before linked issues, comments included: the column is dropped from this text.
OLDER_FOLLOW_UPS = """CREATE TABLE IF NOT EXISTS follow_ups (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,   -- shown as FU-<id>; AUTOINCREMENT: a number is never reused
        kind       TEXT NOT NULL CHECK (kind IN ('fix-later', 'bookmark', 'handover')),
        title      TEXT NOT NULL CHECK (length(trim(title)) > 0),
        note       TEXT NOT NULL DEFAULT '',
        project    TEXT NOT NULL DEFAULT '',            -- point in time: the project name when flagged
        status     TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'picked-up', 'done')),
        issue_url  TEXT NOT NULL DEFAULT '',            -- the GitHub issue, when one was created
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    ) STRICT"""


def _raw():
    """A plain connection: it runs no schema code."""
    conn = sqlite3.connect(paths.history_db_path())
    conn.row_factory = sqlite3.Row
    return conn


def _older(*follow_ups):
    """A store in the shape it had before linked issues, with one follow-up and its event per `(url, note)`."""
    conn = _raw()
    conn.execute("PRAGMA journal_mode = WAL")  # as every version of the app has left a real store
    connection.ensure_history_schema(conn)
    conn.execute(OLDER_FOLLOW_UPS)
    for statement in connection._LOG_SCHEMA:
        if "follow_up_issues" not in statement:
            conn.execute(statement)
    for url, note in follow_ups:
        follow_up_id = conn.execute(
            "INSERT INTO follow_ups (kind, title, note, issue_url, created_at, updated_at)"
            " VALUES ('fix-later', 't', ?, ?, ?, ?)",
            (note, url, T0, T1),
        ).lastrowid
        conn.execute(
            "INSERT INTO follow_up_events (follow_up_id, action_id, kind, how, created_at)"
            " VALUES (?, 'mock-a', 'flagged', 'you', ?)",
            (follow_up_id, T0),
        )
    conn.commit()
    conn.close()


def _open():
    with connection.connect_history() as conn:
        assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1


def _all(table):
    conn = _raw()
    try:
        return [dict(row) for row in conn.execute(f"SELECT * FROM {table} ORDER BY id")]
    finally:
        conn.close()


def _dump(path=None):
    conn = sqlite3.connect(path or paths.history_db_path())
    try:
        return list(conn.iterdump())
    finally:
        conn.close()


def _copies():
    store = paths.history_db_path()
    return sorted(path.name.removeprefix(store.name) for path in store.parent.glob(store.name + ".before*"))


def _copy_path():
    return paths.history_db_path().with_name(paths.history_db_path().name + ".before-linked-issues")


def test_each_link_becomes_a_linked_issue_and_the_column_goes(isolated_db):
    _older((URL, "n"), ("", ""), ("https://github.example.com/bob/mock-api/issues/7", ""))

    _open()

    assert [
        (i["follow_up_id"], i["provider"], i["host"], i["repo_path"], i["issue_number"], i["issue_status"],
         i["created_at"])
        for i in _all("follow_up_issues")
    ] == [
        (1, "github", "github.com", "alice/mock-app", 4, "not-checked", T1),
        (3, "github", "github.example.com", "bob/mock-api", 7, "not-checked", T1),
    ]
    rows = _all("follow_ups")
    assert "issue_url" not in rows[0]
    assert [(r["note"], r["updated_at"]) for r in rows] == [("n", T1), ("", T1), ("", T1)]
    assert len(_all("follow_up_events")) == 3


def test_an_unreadable_link_ends_the_note_and_is_counted_without_the_link(isolated_db, logged):
    _older(("https://example.com/tracker/1", "what broke"), ("see the board", ""))

    _open()

    assert [r["note"] for r in _all("follow_ups")] == [
        "what broke\n\nGitHub issue: https://example.com/tracker/1", "GitHub issue: see the board",
    ]
    assert _all("follow_up_issues") == []
    assert events(logged) == [("history.upgrade_links_unreadable", "WARNING", {"links": 2})]
    assert "tracker" not in json.dumps(logged)


def test_a_second_open_changes_nothing_and_saves_no_other_copy(isolated_db):
    _older((URL, ""))

    _open()
    after = _dump()
    _open()

    assert _dump() == after
    assert _copies() == [".before-linked-issues"]


def test_the_copy_next_to_the_store_holds_the_older_data(isolated_db):
    _older((URL, "n"))
    before = _dump()

    _open()

    assert _dump(_copy_path()) == before


def test_a_failure_halfway_leaves_the_older_data_and_the_next_open_upgrades(isolated_db, monkeypatch, logged):
    _older((URL, ""), ("https://github.com/alice/mock-app/issues/5", ""))
    before = _dump()
    real_insert = linked_issue_rows.insert
    inserted = []

    def fail_on_the_second(conn, follow_up_id, ref, created_at):
        if inserted:
            raise sqlite3.OperationalError("boom")
        inserted.append(real_insert(conn, follow_up_id, ref, created_at))

    with monkeypatch.context() as patch:
        patch.setattr(linked_issue_rows, "insert", fail_on_the_second)
        with pytest.raises(sqlite3.OperationalError, match="boom"):
            _open()

    assert _dump() == before  # no follow_up_issues table either
    assert _dump(_copy_path()) == before
    assert events(logged) == [("history.upgrade_failed", "ERROR", {"error_type": "OperationalError"})]

    _open()

    assert [i["issue_number"] for i in _all("follow_up_issues")] == [4, 5]


def test_two_connections_opening_an_older_store_upgrade_it_once(isolated_db, monkeypatch):
    _older((URL, ""))
    real_check, real_upgrade = upgrade._is_older, upgrade._upgrade
    both_saw_it_older = threading.Barrier(2, timeout=10)
    seen = threading.local()
    upgrades, failures = [], []

    def check(conn):
        older = real_check(conn)
        if not hasattr(seen, "first"):  # hold both at the first test, so one must find the upgrade done at the second
            seen.first = True
            both_saw_it_older.wait()
        return older

    def run(conn, create_tables):
        upgrades.append(conn)
        return real_upgrade(conn, create_tables)

    def open_store():
        try:
            _open()
        except Exception as err:  # a thread's exception would not fail the test by itself
            failures.append(err)

    monkeypatch.setattr(upgrade, "_is_older", check)
    monkeypatch.setattr(upgrade, "_upgrade", run)
    threads = [threading.Thread(target=open_store) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)

    assert not failures and len(upgrades) == 1
    assert len(_all("follow_up_issues")) == 1
