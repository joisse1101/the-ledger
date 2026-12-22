"""The issue_events table and the handover columns in history.db."""

import sqlite3

import pytest

from app.repositories import session_log_store as store
from app.repositories.db import connection, paths

NOW = "2026-12-15T03:12:00+00:00"


def _status_of(issue, events):
    return events[-1]["kind"]  # the real rule lives in the domain; the store only stores what it is given


def _issue():
    handover = store.add_handover("mock-a", NOW, "h.md", "text", 5)
    issue = store.create_handover_issue("Resume: x", "d", "alpha", NOW, handover["id"], "mock-a", "x", "h.md")
    return handover, issue


def test_a_history_store_made_before_gets_the_table_and_columns_and_keeps_its_rows(isolated_db):
    legacy = sqlite3.connect(paths.history_db_path())
    legacy.execute("CREATE TABLE handovers (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL,"
                   " created_at TEXT NOT NULL, pointer TEXT NOT NULL DEFAULT '', text TEXT NOT NULL)")
    legacy.execute("INSERT INTO handovers (session_id, created_at, text) VALUES ('mock-old', ?, 'kept')", (NOW,))
    legacy.commit()
    legacy.close()

    with connection.connect_history():
        pass
    with connection.connect_history():  # a second open changes nothing
        pass

    old = store.latest_handover("mock-old")
    assert old["text"] == "kept" and old["issue_id"] is None and old["message_count"] is None and old["open"] is True


def test_the_issue_the_handover_creates_is_linked_in_one_step(isolated_db):
    handover, issue = _issue()

    assert issue["status"] == "handed-over" and issue["kind"] == "issue"
    saved = store.latest_handover("mock-a")
    assert saved["issue_id"] == issue["id"] and saved["message_count"] == 5 and saved["open"] is True
    assert store.list_events([issue["id"]])[issue["id"]][0]["kind"] == "handover_written"


def test_a_failed_event_insert_rolls_the_whole_creation_back(isolated_db):
    handover = store.add_handover("mock-a", NOW, "h.md", "text")

    with pytest.raises(sqlite3.IntegrityError):  # a null session title breaks the NOT NULL: nothing is kept
        store.create_handover_issue("Resume: x", "d", "alpha", NOW, handover["id"], "mock-a", None, "h.md")

    assert store.list_issues() == [] and store.latest_handover("mock-a")["issue_id"] is None


def test_the_table_refuses_bad_values(isolated_db):
    _, issue = _issue()
    with connection.connect_history() as conn:
        with pytest.raises(sqlite3.IntegrityError):  # an unknown kind
            conn.execute("INSERT INTO issue_events (issue_id, kind, how, session_id, created_at) VALUES (?, 'x', 'you', 's', ?)", (issue["id"], NOW))
        with pytest.raises(sqlite3.IntegrityError):  # a resolve carries no session
            conn.execute("INSERT INTO issue_events (issue_id, kind, how, session_id, created_at) VALUES (?, 'resolved', 'you', 's', ?)", (issue["id"], NOW))
        with pytest.raises(sqlite3.IntegrityError):  # an unknown issue, with foreign keys on
            conn.execute("INSERT INTO issue_events (issue_id, kind, how, session_id, created_at) VALUES (999, 'resumed', 'hand', 's', ?)", (NOW,))
        with pytest.raises(sqlite3.IntegrityError):  # an unknown how
            conn.execute("INSERT INTO issue_events (issue_id, kind, how, session_id, created_at) VALUES (?, 'resumed', 'magic', 's', ?)", (issue["id"], NOW))


def test_an_open_handover_ends_when_its_issue_is_resolved(isolated_db):
    handover, issue = _issue()
    plain = store.add_handover("mock-b", NOW, "", "no issue yet")

    store.add_event(issue["id"], "resolved", "you", None, "", "", NOW, lambda i, e: "closed")

    assert store.latest_handover("mock-a")["open"] is False
    assert store.latest_handover("mock-b")["open"] is True  # no issue: still open
    assert plain["issue_id"] is None


def test_purging_a_session_keeps_its_issue_events_but_not_its_handovers(isolated_db):
    _, issue = _issue()

    store.purge_session("mock-a")

    assert store.latest_handover("mock-a") is None
    kept = store.list_events([issue["id"]])[issue["id"]][0]
    assert kept["session_id"] == "mock-a" and kept["session_title"] == "x" and kept["pointer"] == "h.md"


def test_events_are_found_through_their_session_and_a_deleted_link_restates_the_status(isolated_db):
    _, issue = _issue()
    store.add_event(issue["id"], "linked", "hand", "mock-c", "c", "", NOW, _status_of)

    assert store.unresolved_handover_issue_of("mock-c") == issue["id"]
    assert [i["id"] for i in store.list_issues(session_id="mock-c")] == [issue["id"]]
    assert store.handover_issues_of(["mock-a", "mock-c"])["mock-c"]["role"] == "carrier"
    assert store.handover_issues_of(["mock-a"])["mock-a"]["role"] == "origin"
    event_id = store.list_events([issue["id"]])[issue["id"]][1]["id"]
    assert store.delete_event(issue["id"], event_id, NOW, lambda i, e: "handed-over") is True
    assert store.get_issue(issue["id"])["status"] == "handed-over"
    assert store.delete_event(issue["id"], event_id, NOW, _status_of) is False
