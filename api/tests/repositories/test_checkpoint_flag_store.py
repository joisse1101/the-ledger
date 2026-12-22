"""The checkpoint_flags table in history.db and the store over it."""

import sqlite3

import pytest

from app.repositories import checkpoint_flag_store as flags
from app.repositories import session_log_store as log_store
from app.repositories.db import connection, paths

NOW = "2024-01-01T10:00:00+00:00"
LATER = "2024-01-02T10:00:00+00:00"
EXPECTED_INDEXES = {"checkpoint_flags_by_checkpoint", "checkpoint_flags_by_start", "checkpoint_flags_by_issue"}


def _flag(session_id="mock-s1", checkpoint_id=1, **over):
    fields = dict(
        session_id=session_id, checkpoint_id=checkpoint_id,
        row_at=NOW, excerpt="did the thing", note="look",
    )
    fields.update(over)
    return flags.NewCheckpointFlag(**fields)


def _schema(path):
    conn = sqlite3.connect(path)
    try:
        tables = {r[0]: r[1] for r in conn.execute("SELECT name, sql FROM sqlite_master WHERE type = 'table'")}
        indexes = {r[0]: r[1] for r in conn.execute("SELECT name, sql FROM sqlite_master WHERE type = 'index'")}
        strict = {r[1]: r[5] for r in conn.execute("PRAGMA table_list")}
    finally:
        conn.close()
    return tables, indexes, strict


def test_the_table_its_partial_unique_indexes_and_the_note_check_exist(isolated_db):
    with connection.connect_history():
        pass
    tables, indexes, strict = _schema(paths.history_db_path())
    assert strict["checkpoint_flags"] == 1
    assert "length(note) <= 140" in tables["checkpoint_flags"]
    assert EXPECTED_INDEXES <= set(indexes)
    assert "WHERE checkpoint_id IS NOT NULL" in indexes["checkpoint_flags_by_checkpoint"]
    assert "WHERE checkpoint_id IS NULL" in indexes["checkpoint_flags_by_start"]
    assert "row_kind" not in tables["checkpoint_flags"]


def test_the_snapshot_has_no_checkpoint_flags_table(isolated_db):
    with connection.connect():
        pass
    tables, _, _ = _schema(paths.db_path())
    assert "checkpoint_flags" not in tables


def test_the_started_row_accepts_one_flag_per_session(isolated_db):
    flags.create_flag(_flag(checkpoint_id=None), NOW)
    with pytest.raises(sqlite3.IntegrityError):
        flags.create_flag(_flag(checkpoint_id=None), NOW)
    flags.create_flag(_flag(session_id="mock-s2", checkpoint_id=None), NOW)  # another session is fine
    assert len(flags.list_flags("mock-s1")) == 1


def test_a_second_flag_on_a_checkpoint_is_refused_but_another_checkpoint_is_fine(isolated_db):
    flags.create_flag(_flag(checkpoint_id=1), NOW)
    with pytest.raises(sqlite3.IntegrityError):
        flags.create_flag(_flag(checkpoint_id=1), NOW)
    flags.create_flag(_flag(checkpoint_id=2), NOW)
    flags.create_flag(_flag(session_id="mock-s2", checkpoint_id=1), NOW)
    assert len(flags.list_flags("mock-s1")) == 2


def test_a_note_of_141_characters_is_refused_and_140_is_kept(isolated_db):
    with pytest.raises(sqlite3.IntegrityError):
        flags.create_flag(_flag(note="x" * 141), NOW)
    assert flags.create_flag(_flag(note="x" * 140), NOW)["note"] == "x" * 140


def test_the_table_has_no_row_kind_column_and_the_kind_comes_from_the_checkpoint_id(isolated_db):
    started = flags.create_flag(_flag(checkpoint_id=None), NOW)
    checkpoint = flags.create_flag(_flag(checkpoint_id=3), NOW)
    assert "row_kind" not in started
    assert (flags.row_kind(started), flags.row_kind(checkpoint)) == ("started", "checkpoint")


def test_saving_a_flag_with_an_unknown_issue_is_refused(isolated_db):
    saved = flags.create_flag(_flag(), NOW)
    with pytest.raises(sqlite3.IntegrityError):
        flags.set_issue(saved["id"], 999, "x", LATER)
    assert flags.get_flag(saved["id"])["issue_id"] is None


def test_read_back_by_id_and_by_row(isolated_db):
    saved = flags.create_flag(_flag(checkpoint_id=4), NOW)
    started = flags.create_flag(_flag(checkpoint_id=None), NOW)
    assert saved["issue_id"] is None and saved["evidence_note"] == "" and saved["created_at"] == NOW
    assert flags.get_flag(saved["id"]) == saved
    assert flags.get_for_row("mock-s1", 4) == saved
    assert flags.get_for_row("mock-s1", None) == started
    assert flags.get_for_row("mock-s1", 5) is None and flags.get_for_row("mock-s2", None) is None


def test_set_note_set_and_clear_the_issue(isolated_db):
    issue = log_store.create_issue("issue", "Bug", "", "", NOW)
    saved = flags.create_flag(_flag(), NOW)
    assert flags.set_note(saved["id"], "new", LATER)["note"] == "new"
    tagged = flags.set_issue(saved["id"], issue["id"], "why", LATER)
    assert (tagged["issue_id"], tagged["evidence_note"]) == (issue["id"], "why")
    assert flags.list_by_issues([issue["id"]])[issue["id"]][0]["id"] == saved["id"]
    cleared = flags.clear_issue(saved["id"], LATER)
    assert cleared["issue_id"] is None and cleared["evidence_note"] == ""
    assert flags.set_note(404, "x", LATER) is None


def test_deleting_a_flag_drops_it_from_the_issue_evidence(isolated_db):
    issue = log_store.create_issue("issue", "Bug", "", "", NOW)
    saved = flags.create_flag(_flag(), NOW)
    flags.set_issue(saved["id"], issue["id"], "", LATER)
    assert flags.delete_flag(saved["id"]) is True and flags.delete_flag(saved["id"]) is False
    assert flags.list_by_issues([issue["id"]]) == {}
    assert log_store.get_issue(issue["id"]) is not None


def test_raise_issue_saves_the_open_issue_the_found_link_and_the_tag_in_one_transaction(isolated_db):
    saved = flags.create_flag(_flag(note="the cause"), NOW)
    issue, flag = flags.raise_issue(saved["id"], "Crash", "did the thing", LATER)
    assert (issue["status"], issue["kind"], issue["issue_url"]) == ("open", "issue", "")
    assert flag["issue_id"] == issue["id"] and flag["evidence_note"] == "the cause"
    assert [(l["session_id"], l["role"]) for l in log_store.issue_links([issue["id"]])[issue["id"]]] == [("mock-s1", "found")]


def test_raise_issue_on_an_unknown_flag_saves_nothing(isolated_db):
    with pytest.raises(LookupError):
        flags.raise_issue(404, "Crash", "", LATER)
    assert log_store.list_issues() == []


def test_raise_issue_rolls_back_as_a_whole_when_a_step_fails(isolated_db, monkeypatch):
    saved = flags.create_flag(_flag(), NOW)
    with connection.connect_history() as conn:  # make the final tagging step fail
        conn.execute(
            "CREATE TRIGGER no_tag BEFORE UPDATE OF issue_id ON checkpoint_flags"
            " BEGIN SELECT RAISE(ABORT, 'no'); END"
        )
    with pytest.raises(sqlite3.DatabaseError):
        flags.raise_issue(saved["id"], "Crash", "", LATER)
    assert log_store.list_issues() == [] and log_store.issue_links([1]) == {}
    assert flags.get_flag(saved["id"])["issue_id"] is None


def test_a_flag_survives_purging_its_session_and_keeps_its_text(isolated_db):
    saved = flags.create_flag(_flag(), NOW)
    log_store.purge_session("mock-s1")
    assert flags.get_flag(saved["id"]) == saved
