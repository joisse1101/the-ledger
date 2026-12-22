"""The notes table in history.db and the store over it."""

import sqlite3

import pytest

from app.repositories import note_store as notes
from app.repositories import session_log_store as log_store
from app.repositories.db import connection, paths

NOW = "2024-01-01T10:00:00+00:00"
LATER = "2024-01-02T10:00:00+00:00"
EXPECTED_INDEXES = {"notes_by_session", "notes_by_issue", "notes_by_remind"}


def _note(**over):
    fields = dict(kind="thought", text="remember the cache", session_id=None, issue_id=None)
    fields.update(over)
    return notes.NewNote(**fields)


def _schema(path):
    conn = sqlite3.connect(path)
    try:
        tables = {r[0]: r[1] for r in conn.execute("SELECT name, sql FROM sqlite_master WHERE type = 'table'")}
        indexes = {r[0]: r[1] for r in conn.execute("SELECT name, sql FROM sqlite_master WHERE type = 'index'")}
        strict = {r[1]: r[5] for r in conn.execute("PRAGMA table_list")}
    finally:
        conn.close()
    return tables, indexes, strict


def test_the_table_its_text_check_and_the_partial_reminder_index_exist(isolated_db):
    with connection.connect_history():
        pass
    tables, indexes, strict = _schema(paths.history_db_path())
    assert strict["notes"] == 1
    assert "length(trim(text)) > 0" in tables["notes"]
    assert "'log', 'issue', 'thought'" in tables["notes"]
    assert EXPECTED_INDEXES <= set(indexes)
    assert "WHERE done_at IS NULL" in indexes["notes_by_remind"]


def test_blank_text_is_refused_by_the_table(isolated_db):
    with pytest.raises(sqlite3.IntegrityError):
        notes.create_note(_note(text="   "), NOW)
    assert notes.list_notes() == []


def test_an_unknown_issue_id_is_refused_by_the_foreign_key(isolated_db):
    with pytest.raises(sqlite3.IntegrityError):
        notes.create_note(_note(issue_id=99), NOW)


def test_an_issue_note_makes_its_open_issue_in_one_transaction(isolated_db):
    saved = notes.create_note(_note(kind="issue", next_action="ship it"), NOW, notes.NewNoteIssue("Cache", "body", "alpha"))
    issue = log_store.get_issue(saved["issue_id"])
    assert (issue["kind"], issue["status"], issue["repo"], issue["issue_url"]) == ("issue", "open", "alpha", "")
    assert log_store.issue_links([issue["id"]]) == {}
    assert saved["next_action"] == "ship it"


def test_an_issue_note_with_a_session_links_it_as_found(isolated_db):
    saved = notes.create_note(_note(kind="issue", session_id="mock-s1"), NOW, notes.NewNoteIssue("T", "b", "alpha"))
    assert [l["role"] for l in log_store.issue_links([saved["issue_id"]])[saved["issue_id"]]] == ["found"]


def test_a_failed_issue_note_saves_no_issue(isolated_db):
    with pytest.raises(sqlite3.IntegrityError):
        notes.create_note(_note(kind="issue", text=" "), NOW, notes.NewNoteIssue("T", "b", "alpha"))
    assert log_store.list_issues() == []


def test_undo_removes_an_issue_note_and_the_issue_it_made(isolated_db):
    saved = notes.create_note(_note(kind="issue", session_id="mock-s1"), NOW, notes.NewNoteIssue("T", "b", "alpha"))
    assert notes.delete_note(saved["id"]) is True
    assert log_store.list_issues() == [] and log_store.issue_links([saved["issue_id"]]) == {}
    assert notes.delete_note(saved["id"]) is False


def test_undo_keeps_the_issue_when_another_note_is_tagged_to_it(isolated_db):
    saved = notes.create_note(_note(kind="issue"), NOW, notes.NewNoteIssue("T", "b", "alpha"))
    notes.create_note(_note(issue_id=saved["issue_id"]), LATER)
    notes.delete_note(saved["id"])
    assert log_store.get_issue(saved["issue_id"]) is not None


def test_undo_keeps_the_issue_once_it_is_no_longer_plain_open(isolated_db):
    saved = notes.create_note(_note(kind="issue"), NOW, notes.NewNoteIssue("T", "b", "alpha"))
    log_store.update_issue(saved["issue_id"], LATER, "closed", None)
    notes.delete_note(saved["id"])
    assert log_store.get_issue(saved["issue_id"]) is not None


def test_listing_filters_by_session_and_issue_oldest_first(isolated_db):
    first = notes.create_note(_note(session_id="mock-s1"), NOW)
    second = notes.create_note(_note(session_id="mock-s1"), LATER)
    notes.create_note(_note(session_id="mock-s2"), LATER)
    assert [n["id"] for n in notes.list_notes(session_id="mock-s1")] == [first["id"], second["id"]]
    tagged = notes.create_note(_note(kind="issue"), NOW, notes.NewNoteIssue("T", "b", "alpha"))
    assert [n["id"] for n in notes.list_notes(issue_id=tagged["issue_id"])] == [tagged["id"]]
    assert len(notes.list_by_issues([tagged["issue_id"]])[tagged["issue_id"]]) == 1


def test_the_due_list_holds_past_reminders_that_are_not_done(isolated_db):
    due = notes.create_note(_note(remind_at=NOW), NOW)
    notes.create_note(_note(remind_at="2024-02-01T08:00:00+00:00"), NOW)
    notes.create_note(_note(), NOW)
    done = notes.create_note(_note(remind_at=NOW), NOW)
    notes.mark_done(done["id"], LATER)
    assert [n["id"] for n in notes.list_due(LATER)] == [due["id"]]


def test_done_is_set_once(isolated_db):
    saved = notes.create_note(_note(remind_at=NOW), NOW)
    notes.mark_done(saved["id"], NOW)
    assert notes.mark_done(saved["id"], LATER)["done_at"] == NOW


def test_a_note_survives_purging_its_session(isolated_db):
    saved = notes.create_note(_note(session_id="mock-s1"), NOW)
    log_store.purge_session("mock-s1")
    assert notes.get_note(saved["id"]) == saved
