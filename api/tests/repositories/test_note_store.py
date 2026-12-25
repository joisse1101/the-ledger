"""The notes table in history.db and the store over it."""

import sqlite3

import pytest

from app.core.linked_issue import IssueRef
from app.repositories import linked_issue_store
from app.repositories import note_store as notes
from app.repositories import session_log_store as log_store
from app.repositories.db import connection, paths

NOW = "2024-01-01T10:00:00+00:00"
LATER = "2024-01-02T10:00:00+00:00"
EXPECTED_INDEXES = {"notes_by_session", "notes_by_follow_up", "notes_by_remind"}


def _note(**over):
    fields = dict(kind="thought", text="remember the cache", session_id=None)
    fields.update(over)
    return notes.NewNote(**fields)


def _flagged(at=NOW, **over):
    return notes.create_note(_note(**over), at, log_store.NewFollowUp("fix-later", "Cache"))


def _tag(note_id, follow_up_id):
    """Tag a note to a follow-up, as the upgrade leaves a note tagged to an issue."""
    with connection.connect_history() as conn:
        conn.execute("UPDATE notes SET follow_up_id = ? WHERE id = ?", (follow_up_id, note_id))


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
    assert "'log', 'thought'" in tables["notes"]
    assert EXPECTED_INDEXES <= set(indexes)
    assert "WHERE done_at IS NULL" in indexes["notes_by_remind"]


def test_blank_text_is_refused_by_the_table(isolated_db):
    with pytest.raises(sqlite3.IntegrityError):
        notes.create_note(_note(text="   "), NOW)
    assert notes.list_notes() == []


def test_the_issue_type_is_refused_by_the_table(isolated_db):
    with pytest.raises(sqlite3.IntegrityError):
        notes.create_note(_note(kind="issue"), NOW)


def test_a_flagged_note_is_saved_with_its_follow_up_and_event(isolated_db):
    saved = _flagged(session_id="mock-s1", next_action="ship it")

    follow_up = log_store.get_follow_up(saved["flag_follow_up_id"])
    assert (follow_up["kind"], follow_up["status"]) == ("fix-later", "waiting")
    assert saved["follow_up_id"] is None and saved["next_action"] == "ship it"
    event = log_store.list_events([follow_up["id"]])[follow_up["id"]][0]
    assert (event["kind"], event["session_id"]) == ("flagged", "mock-s1")


def test_a_flagged_note_needs_no_session(isolated_db):
    saved = _flagged()

    assert log_store.list_events([saved["flag_follow_up_id"]])[saved["flag_follow_up_id"]][0]["session_id"] is None


def test_a_failed_second_insert_saves_neither_note_nor_follow_up(isolated_db):
    with pytest.raises(sqlite3.IntegrityError):  # the follow-up's blank title is refused after the note is in
        notes.create_note(_note(), NOW, log_store.NewFollowUp("fix-later", " "))

    assert notes.list_notes() == [] and log_store.list_follow_ups() == []


def test_undo_removes_a_flagged_note_and_the_follow_up_it_made(isolated_db):
    saved = _flagged(session_id="mock-s1")

    assert notes.delete_note(saved["id"]) is True

    assert log_store.list_follow_ups() == [] and log_store.list_events([saved["flag_follow_up_id"]]) == {}
    assert notes.delete_note(saved["id"]) is False


def test_undo_keeps_the_follow_up_when_another_note_is_on_it(isolated_db):
    saved = _flagged()
    other = notes.create_note(_note(), LATER)
    _tag(other["id"], saved["flag_follow_up_id"])

    notes.delete_note(saved["id"])

    assert log_store.get_follow_up(saved["flag_follow_up_id"]) is not None


@pytest.mark.parametrize("removed_at", [None, LATER], ids=["linked", "removed"])
def test_undo_keeps_the_follow_up_that_has_a_linked_issue(isolated_db, removed_at):
    saved = _flagged()
    follow_up_id = saved["flag_follow_up_id"]
    linked_issue_store.add(follow_up_id, IssueRef("github", "github.com", "alice/mock-app", 1), LATER)
    with connection.connect_history() as conn:
        conn.execute("UPDATE follow_up_issues SET deleted_at = ?", (removed_at,))

    assert notes.delete_note(saved["id"]) is True

    assert log_store.get_follow_up(follow_up_id) is not None


def test_undo_keeps_the_follow_up_once_something_happened_to_it(isolated_db):
    saved = _flagged()
    log_store.add_event(
        saved["flag_follow_up_id"], "mock-a1", log_store.NewEvent("done", "you"), LATER, lambda f, e: "done"
    )

    notes.delete_note(saved["id"])

    assert log_store.get_follow_up(saved["flag_follow_up_id"]) is not None


def test_listing_filters_by_session_and_follow_up_oldest_first(isolated_db):
    first = notes.create_note(_note(session_id="mock-s1"), NOW)
    second = notes.create_note(_note(session_id="mock-s1"), LATER)
    notes.create_note(_note(session_id="mock-s2"), LATER)
    assert [n["id"] for n in notes.list_notes(session_id="mock-s1")] == [first["id"], second["id"]]
    flagged = _flagged()
    follow_up_id = flagged["flag_follow_up_id"]
    _tag(first["id"], follow_up_id)

    on_it = [flagged["id"], first["id"]]  # both written at NOW: oldest first, then by id
    assert [n["id"] for n in notes.list_notes(follow_up_id=follow_up_id)] == sorted(on_it)
    assert [n["id"] for n in notes.list_by_follow_ups([follow_up_id])[follow_up_id]] == sorted(on_it)
    assert notes.list_by_follow_ups([]) == {}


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
