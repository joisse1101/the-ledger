"""Note rules: reminder days, snooze, done, Issue notes. `now` is passed in, so no clock is read."""

from datetime import date, datetime, timedelta, timezone

import pytest

from app.repositories import note_store, session_log_store as store
from app.services import note_service as service
from app.services.errors import Conflict, InvalidInput, NotFound

NOW = datetime(2024, 3, 5, 12, 0, tzinfo=timezone.utc)
TODAY = NOW.astimezone().date()


def test_a_quick_thought_needs_only_text(isolated_db):
    note = service.create_note("thought", "  remember this ", now=NOW)
    assert (note["kind"], note["text"], note["session_id"], note["issue_id"], note["remind_at"]) == (
        "thought", "remember this", None, None, None)


def test_empty_or_blank_text_is_refused_and_saves_nothing(isolated_db):
    with pytest.raises(InvalidInput):
        service.create_note("log", "   ", now=NOW)
    assert note_store.list_notes() == []


def test_a_reminder_day_in_the_past_is_refused(isolated_db):
    with pytest.raises(InvalidInput):
        service.create_note("log", "x", remind_on=TODAY - timedelta(days=1), now=NOW)
    assert note_store.list_notes() == []


def test_today_is_allowed_and_stored_as_eight_local_in_utc(isolated_db):
    note = service.create_note("log", "x", remind_on=TODAY, now=NOW)
    stored = datetime.fromisoformat(note["remind_at"])
    assert stored.utcoffset() == timedelta(0) and note["remind_at"].endswith("+00:00")
    local = stored.astimezone()
    assert (local.date(), local.hour, local.minute) == (TODAY, 8, 0)


def test_an_unknown_session_or_issue_is_not_found(isolated_db):
    with pytest.raises(NotFound):
        service.create_note("log", "x", session_id="mock-none", now=NOW)
    with pytest.raises(NotFound):
        service.create_note("log", "x", issue_id=99, now=NOW)


def test_an_issue_note_needs_a_repo(isolated_db):
    with pytest.raises(InvalidInput, match="needs one"):
        service.create_note("issue", "Cache bug", now=NOW)
    assert store.list_issues() == []


def test_an_issue_note_makes_an_open_issue_with_no_session(isolated_db):
    note = service.create_note("issue", "Cache bug\nmore", repo="alpha", next_action="reproduce", now=NOW)
    issue = store.get_issue(note["issue_id"])
    assert (issue["title"], issue["status"], issue["repo"]) == ("Cache bug", "open", "alpha")
    assert store.issue_links([issue["id"]]) == {}


def test_an_issue_note_refuses_an_existing_issue_id(isolated_db):
    issue = store.create_issue("issue", "T", "", "", NOW.isoformat())
    with pytest.raises(InvalidInput):
        service.create_note("issue", "x", issue_id=issue["id"], repo="alpha", now=NOW)


def test_snooze_moves_the_reminder_and_the_note_leaves_then_returns_to_the_due_list(isolated_db):
    note = service.create_note("log", "x", remind_on=TODAY, now=NOW)
    due_at = datetime.fromisoformat(note["remind_at"])
    assert [n["id"] for n in service.list_due(due_at)] == [note["id"]]
    moved = service.snooze(note["id"], "hour", now=due_at)
    assert datetime.fromisoformat(moved["remind_at"]) == due_at + timedelta(hours=1)
    assert service.list_due(due_at) == []
    assert [n["id"] for n in service.list_due(due_at + timedelta(hours=1))] == [note["id"]]


def test_snooze_to_tomorrow_is_eight_local_tomorrow(isolated_db):
    note = service.create_note("log", "x", remind_on=TODAY, now=NOW)
    moved = service.snooze(note["id"], "tomorrow", now=NOW)
    local = datetime.fromisoformat(moved["remind_at"]).astimezone()
    assert (local.date(), local.hour, local.minute) == (TODAY + timedelta(days=1), 8, 0)


def test_done_never_returns_to_the_due_list(isolated_db):
    note = service.create_note("log", "x", remind_on=TODAY, now=NOW)
    later = datetime.fromisoformat(note["remind_at"]) + timedelta(days=30)
    service.mark_done(note["id"], now=later)
    assert service.list_due(later + timedelta(days=30)) == []
    with pytest.raises(Conflict):
        service.snooze(note["id"], "hour", now=later)


def test_snooze_rejects_an_unknown_target_and_a_missing_note(isolated_db):
    with pytest.raises(InvalidInput):
        service.snooze(1, "week", now=NOW)
    with pytest.raises(NotFound):
        service.snooze(99, "hour", now=NOW)
    with pytest.raises(NotFound):
        service.mark_done(99)
    with pytest.raises(NotFound):
        service.undo(99)


def test_undo_removes_the_note(isolated_db):
    note = service.create_note("thought", "x", now=NOW)
    service.undo(note["id"])
    assert note_store.list_notes() == []


def test_an_edit_changes_only_the_fields_sent_and_keeps_the_rest(isolated_db):
    note = service.create_note("log", "first", next_action="call", now=NOW)
    edited = service.update_note(note["id"], {"text": " second ", "remind_on": TODAY + timedelta(days=1)}, now=NOW)
    assert (edited["text"], edited["next_action"], edited["kind"]) == ("second", "call", "log")
    assert edited["remind_at"] is not None
    cleared = service.update_note(note["id"], {"remind_on": None}, now=NOW)
    assert cleared["remind_at"] is None


def test_an_edit_refuses_blank_text_and_a_past_day_and_changes_nothing(isolated_db):
    note = service.create_note("thought", "keep", now=NOW)
    with pytest.raises(InvalidInput):
        service.update_note(note["id"], {"text": "  "}, now=NOW)
    with pytest.raises(InvalidInput):
        service.update_note(note["id"], {"remind_on": TODAY - timedelta(days=1)}, now=NOW)
    assert note_store.get_note(note["id"])["text"] == "keep"


def test_an_edit_of_an_unknown_note_or_issue_is_not_found(isolated_db):
    with pytest.raises(NotFound):
        service.update_note(999, {"text": "x"}, now=NOW)
    note = service.create_note("thought", "x", now=NOW)
    with pytest.raises(NotFound):
        service.update_note(note["id"], {"issue_id": 999}, now=NOW)
