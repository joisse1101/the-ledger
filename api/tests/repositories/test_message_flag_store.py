"""The message_flags table in history.db and the store over it."""

import sqlite3

import pytest

from app.repositories import message_flag_store as flags
from app.repositories import session_log_store as log_store
from app.repositories.db import connection, paths

NOW = "2024-01-01T10:00:00+00:00"
LATER = "2024-01-02T10:00:00+00:00"
EXPECTED_INDEXES = {"message_flags_by_anchor", "message_flags_by_issue"}


def _flag(session_id="mock-s1", index=0, entry_uuid="mock-u1", block=0, **over):
    fields = dict(
        session_id=session_id, entry_uuid=entry_uuid, block_position=block, message_index=index,
        role="assistant", kind="text", message_at=NOW, excerpt="the bug is here", note="look",
    )
    fields.update(over)
    return flags.NewMessageFlag(**fields)


def _schema(path):
    conn = sqlite3.connect(path)
    try:
        tables = {r[0]: r[1] for r in conn.execute("SELECT name, sql FROM sqlite_master WHERE type = 'table'")}
        indexes = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'index'")}
        strict = {r[1]: r[5] for r in conn.execute("PRAGMA table_list")}
    finally:
        conn.close()
    return tables, indexes, strict


def test_empty_store_gets_the_table_its_indexes_and_strict_typing(isolated_db):
    with connection.connect_history():
        pass
    tables, indexes, strict = _schema(paths.history_db_path())
    assert "message_flags" in tables
    assert EXPECTED_INDEXES <= indexes
    assert strict["message_flags"] == 1


def test_an_older_store_gets_the_table_and_keeps_its_rows(isolated_db):
    legacy = sqlite3.connect(paths.history_db_path())
    legacy.execute(
        "CREATE TABLE flagged_issues (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, title TEXT NOT NULL,"
        " description TEXT NOT NULL DEFAULT '', repo TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open',"
        " created_at TEXT NOT NULL, updated_at TEXT NOT NULL, issue_url TEXT NOT NULL DEFAULT '')"
    )
    legacy.execute(
        "INSERT INTO flagged_issues (kind, title, created_at, updated_at) VALUES ('issue', 'Old bug', 'x', 'x')"
    )
    legacy.commit()
    legacy.close()

    with connection.connect_history() as conn:
        assert conn.execute("SELECT title FROM flagged_issues").fetchone()["title"] == "Old bug"
    tables, indexes, _ = _schema(paths.history_db_path())
    assert "message_flags" in tables and EXPECTED_INDEXES <= indexes


def test_opening_the_store_twice_changes_nothing(isolated_db):
    flags.create_flag(_flag(), NOW)
    with connection.connect_history():
        pass
    assert len(flags.list_flags("mock-s1")) == 1


def test_the_snapshot_has_no_message_flags_table(isolated_db):
    with connection.connect():
        pass
    tables, _, _ = _schema(paths.db_path())
    assert "message_flags" not in tables


def test_foreign_keys_are_enforced_on_every_connection(isolated_db):
    with connection.connect_history() as conn:
        assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1
    with connection.connect() as conn:
        assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1


def test_saving_a_flag_with_an_unknown_issue_id_is_refused(isolated_db):
    with pytest.raises(sqlite3.IntegrityError):
        flags.create_flag(_flag(), NOW, issue_id=999)
    assert flags.list_flags("mock-s1") == []


def test_create_and_read_back_by_id_anchor_and_index(isolated_db):
    saved = flags.create_flag(_flag(index=3, entry_uuid="mock-u9", block=1), NOW)
    assert saved["issue_id"] is None and saved["evidence_note"] == "" and saved["created_at"] == NOW
    assert flags.get_flag(saved["id"]) == saved
    assert flags.get_by_anchor("mock-s1", "mock-u9", 1) == saved
    assert flags.get_by_anchor("mock-s1", "mock-u9", 0) is None
    assert flags.get_by_index("mock-s1", 3) == saved
    assert flags.get_by_index("mock-s2", 3) is None
    assert flags.get_flag(12345) is None


def test_list_by_session_is_in_message_order_and_scoped(isolated_db):
    flags.create_flag(_flag(index=5, entry_uuid="mock-u5"), NOW)
    flags.create_flag(_flag(index=2, entry_uuid="mock-u2"), NOW)
    flags.create_flag(_flag(session_id="mock-s2", index=0), NOW)
    assert [f["message_index"] for f in flags.list_flags("mock-s1")] == [2, 5]
    assert flags.list_flags("mock-none") == []


def test_a_second_flag_on_the_same_message_index_is_refused(isolated_db):
    flags.create_flag(_flag(index=1, entry_uuid="mock-u1"), NOW)
    with pytest.raises(sqlite3.IntegrityError):
        flags.create_flag(_flag(index=1, entry_uuid="mock-other"), NOW)
    assert len(flags.list_flags("mock-s1")) == 1


def test_a_second_flag_on_the_same_anchor_is_refused_even_with_another_index(isolated_db):
    flags.create_flag(_flag(index=1, entry_uuid="mock-u1", block=0), NOW)
    with pytest.raises(sqlite3.IntegrityError):
        flags.create_flag(_flag(index=2, entry_uuid="mock-u1", block=0), NOW)
    flags.create_flag(_flag(index=3, entry_uuid="mock-u1", block=1), NOW)  # another block of that entry is fine
    flags.create_flag(_flag(session_id="mock-s2", index=1, entry_uuid="mock-u1", block=0), NOW)  # another session too
    assert len(flags.list_flags("mock-s1")) == 2


def test_entries_without_a_uuid_are_unique_by_index_only(isolated_db):
    flags.create_flag(_flag(index=1, entry_uuid=None), NOW)
    flags.create_flag(_flag(index=2, entry_uuid=None), NOW)
    assert [f["message_index"] for f in flags.list_flags("mock-s1")] == [1, 2]


@pytest.mark.parametrize(
    "over",
    [{"role": "system"}, {"kind": "tool_use"}, {"block_position": -1}, {"message_index": -1}],
)
def test_the_checks_refuse_bad_values(isolated_db, over):
    with pytest.raises(sqlite3.IntegrityError):
        flags.create_flag(_flag(**over), NOW)


def test_delete_removes_one_flag_and_says_whether_it_existed(isolated_db):
    saved = flags.create_flag(_flag(), NOW)
    assert flags.delete_flag(saved["id"]) is True
    assert flags.delete_flag(saved["id"]) is False
    assert flags.get_flag(saved["id"]) is None


def test_set_and_clear_the_issue_with_its_evidence_note(isolated_db):
    issue = log_store.create_issue("issue", "Bug", "", "example/repo", NOW)
    other = log_store.create_issue("issue", "Other", "", "example/repo", NOW)
    saved = flags.create_flag(_flag(), NOW)

    tagged = flags.set_issue(saved["id"], issue["id"], "shows the cause", LATER)
    assert (tagged["issue_id"], tagged["evidence_note"], tagged["updated_at"]) == (issue["id"], "shows the cause", LATER)
    assert tagged["created_at"] == NOW

    changed = flags.set_issue(saved["id"], other["id"], "", LATER)
    assert changed["issue_id"] == other["id"] and changed["evidence_note"] == ""

    flags.set_issue(saved["id"], issue["id"], "again", LATER)
    cleared = flags.clear_issue(saved["id"], LATER)
    assert cleared["issue_id"] is None and cleared["evidence_note"] == ""


def test_tagging_to_an_unknown_issue_is_refused_and_keeps_the_flag_as_it_was(isolated_db):
    saved = flags.create_flag(_flag(), NOW)
    with pytest.raises(sqlite3.IntegrityError):
        flags.set_issue(saved["id"], 999, "x", LATER)
    assert flags.get_flag(saved["id"])["issue_id"] is None


def test_set_and_clear_on_an_unknown_flag_return_none(isolated_db):
    issue = log_store.create_issue("issue", "Bug", "", "", NOW)
    assert flags.set_issue(404, issue["id"], "", LATER) is None
    assert flags.clear_issue(404, LATER) is None


def test_an_issue_that_a_flag_points_at_cannot_be_deleted(isolated_db):
    issue = log_store.create_issue("issue", "Bug", "", "", NOW)
    flags.create_flag(_flag(), NOW, issue_id=issue["id"])
    with connection.connect_history() as conn:
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute("DELETE FROM flagged_issues WHERE id = ?", (issue["id"],))


def test_one_transaction_saves_the_issue_its_found_link_and_the_flag(isolated_db):
    new_issue = flags.NewIssue("Crash on save", "details", "example/repo", "https://example.com/issues/1")
    issue, flag = flags.create_issue_with_flag(new_issue, _flag(), NOW)

    assert (issue["kind"], issue["status"], issue["issue_url"], issue["repo"]) == (
        "issue", "written", "https://example.com/issues/1", "example/repo",
    )
    assert flag["issue_id"] == issue["id"] and flag["session_id"] == "mock-s1"
    links = log_store.issue_links([issue["id"]])[issue["id"]]
    assert [(l["session_id"], l["role"]) for l in links] == [("mock-s1", "found")]
    assert flags.get_flag(flag["id"]) == flag
    assert log_store.get_issue(issue["id"]) == issue


def test_the_one_transaction_rolls_back_as_a_whole_when_the_flag_insert_fails(isolated_db):
    flags.create_flag(_flag(index=1, entry_uuid="mock-u1"), NOW)  # the message is already flagged
    new_issue = flags.NewIssue("Dup", "", "example/repo", "https://example.com/issues/2")

    with pytest.raises(sqlite3.IntegrityError):
        flags.create_issue_with_flag(new_issue, _flag(index=1, entry_uuid="mock-u1"), LATER)

    assert log_store.list_issues() == []
    assert log_store.issue_links([1]) == {}
    assert len(flags.list_flags("mock-s1")) == 1
