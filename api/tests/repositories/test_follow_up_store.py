"""The follow-up tables in a new history.db: they exist, and they refuse bad values."""

import sqlite3

import pytest

from app.repositories.db import connection, paths

NOW = "2026-12-15T03:12:00+00:00"
NEW_TABLES = {"follow_ups", "follow_up_events", "note_flags"}
OLD_TABLES = {"flagged_issues", "issue_events", "issue_sessions"}
NEW_INDEXES = {
    "follow_up_events_by_follow_up", "follow_up_events_by_session", "follow_up_events_by_action",
    "note_flags_by_follow_up", "message_flags_by_follow_up", "checkpoint_flags_by_follow_up",
    "notes_by_follow_up", "handovers_by_follow_up",
}


def _names(path, type_):
    conn = sqlite3.connect(path)
    try:
        return {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = ?", (type_,))}
    finally:
        conn.close()


def _insert_follow_up(conn, kind="fix-later", status="waiting", title="t"):
    return conn.execute(
        "INSERT INTO follow_ups (kind, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        (kind, title, status, NOW, NOW),
    ).lastrowid


def _insert_event(conn, follow_up_id, kind="flagged", session_id=None, how="you"):
    conn.execute(
        "INSERT INTO follow_up_events (follow_up_id, action_id, kind, how, session_id, created_at)"
        " VALUES (?, 'mock-action', ?, ?, ?, ?)",
        (follow_up_id, kind, how, session_id, NOW),
    )


def test_a_new_store_has_the_tables_and_indexes_and_none_of_the_older_ones(isolated_db):
    with connection.connect_history():
        pass
    path = paths.history_db_path()
    assert NEW_TABLES <= _names(path, "table")
    assert not OLD_TABLES & _names(path, "table")
    assert NEW_INDEXES <= _names(path, "index")
    assert not (path.parent / f"{path.name}.before-follow-ups").exists()


def test_the_snapshot_has_no_follow_up_tables(isolated_db):
    with connection.connect():
        pass
    assert not NEW_TABLES & _names(paths.db_path(), "table")


@pytest.mark.parametrize("over", [{"kind": "issue"}, {"status": "resumed"}, {"title": "  "}])
def test_a_bad_kind_status_or_title_is_refused(isolated_db, over):
    with connection.connect_history() as conn:
        with pytest.raises(sqlite3.IntegrityError):
            _insert_follow_up(conn, **over)
        follow_up_id = _insert_follow_up(conn)
        column, value = next(iter(over.items()))
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(f"UPDATE follow_ups SET {column} = ? WHERE id = ?", (value, follow_up_id))
        assert conn.execute("SELECT kind, status, title FROM follow_ups").fetchone()[:] == ("fix-later", "waiting", "t")


@pytest.mark.parametrize("kind", ["handover_written", "picked_up", "linked", "dismissed"])
def test_an_event_that_needs_a_session_is_refused_without_one(isolated_db, kind):
    with connection.connect_history() as conn:
        follow_up_id = _insert_follow_up(conn)
        with pytest.raises(sqlite3.IntegrityError):
            _insert_event(conn, follow_up_id, kind)
        _insert_event(conn, follow_up_id, kind, session_id="mock-s1")


def test_an_event_without_a_session_and_a_bad_event(isolated_db):
    with connection.connect_history() as conn:
        follow_up_id = _insert_follow_up(conn)
        for kind in ("flagged", "done", "reopened"):
            _insert_event(conn, follow_up_id, kind)
        for over in ({"kind": "resumed", "session_id": "mock-s1"}, {"how": "magic"}):
            with pytest.raises(sqlite3.IntegrityError):
                _insert_event(conn, follow_up_id, **over)
        with pytest.raises(sqlite3.IntegrityError):  # an unknown follow-up, with foreign keys on
            _insert_event(conn, 999)
        with pytest.raises(sqlite3.IntegrityError):  # a follow-up with events cannot be deleted
            conn.execute("DELETE FROM follow_ups WHERE id = ?", (follow_up_id,))


def test_a_deleted_follow_up_number_is_not_used_again(isolated_db):
    with connection.connect_history() as conn:
        first = _insert_follow_up(conn)
        conn.execute("DELETE FROM follow_ups WHERE id = ?", (first,))
        assert _insert_follow_up(conn) == first + 1
