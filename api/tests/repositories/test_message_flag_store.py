"""The message_flags table in history.db and the store over it."""

import sqlite3

import pytest

from app.repositories import message_flag_store as flags
from app.repositories import session_log_store as log_store
from app.repositories.db import connection, paths

NOW = "2024-01-01T10:00:00+00:00"
LATER = "2024-01-02T10:00:00+00:00"
EXPECTED_INDEXES = {"message_flags_by_anchor", "message_flags_by_follow_up"}


def _flag(session_id="mock-s1", index=0, entry_uuid="mock-u1", block=0, **over):
    fields = dict(
        session_id=session_id, entry_uuid=entry_uuid, block_position=block, message_index=index,
        role="assistant", kind="text", message_at=NOW, excerpt="the bug is here",
    )
    fields.update(over)
    return flags.NewMessageFlag(**fields)


def _save(flag, at=NOW):
    """Save `flag` with a follow-up; returns the flag row."""
    return flags.create_flag(flag, log_store.NewFollowUp("bookmark", "Look", note="look"), at)[1]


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


def test_opening_the_store_twice_changes_nothing(isolated_db):
    _save(_flag(), NOW)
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


def test_create_and_read_back_by_id_anchor_and_index(isolated_db):
    saved = _save(_flag(index=3, entry_uuid="mock-u9", block=1), NOW)
    assert saved["created_at"] == NOW
    assert flags.get_flag(saved["id"]) == saved
    assert flags.get_by_anchor("mock-s1", "mock-u9", 1) == saved
    assert flags.get_by_anchor("mock-s1", "mock-u9", 0) is None
    assert flags.get_by_index("mock-s1", 3) == saved
    assert flags.get_by_index("mock-s2", 3) is None
    assert flags.get_flag(12345) is None


def test_list_by_session_is_in_message_order_and_scoped(isolated_db):
    _save(_flag(index=5, entry_uuid="mock-u5"), NOW)
    _save(_flag(index=2, entry_uuid="mock-u2"), NOW)
    _save(_flag(session_id="mock-s2", index=0), NOW)
    assert [f["message_index"] for f in flags.list_flags("mock-s1")] == [2, 5]
    assert flags.list_flags("mock-none") == []


def test_a_second_flag_on_the_same_message_index_is_refused(isolated_db):
    _save(_flag(index=1, entry_uuid="mock-u1"), NOW)
    with pytest.raises(sqlite3.IntegrityError):
        _save(_flag(index=1, entry_uuid="mock-other"), NOW)
    assert len(flags.list_flags("mock-s1")) == 1


def test_a_second_flag_on_the_same_anchor_is_refused_even_with_another_index(isolated_db):
    _save(_flag(index=1, entry_uuid="mock-u1", block=0), NOW)
    with pytest.raises(sqlite3.IntegrityError):
        _save(_flag(index=2, entry_uuid="mock-u1", block=0), NOW)
    _save(_flag(index=3, entry_uuid="mock-u1", block=1), NOW)  # another block of that entry is fine
    _save(_flag(session_id="mock-s2", index=1, entry_uuid="mock-u1", block=0), NOW)  # another session too
    assert len(flags.list_flags("mock-s1")) == 2


def test_entries_without_a_uuid_are_unique_by_index_only(isolated_db):
    _save(_flag(index=1, entry_uuid=None), NOW)
    _save(_flag(index=2, entry_uuid=None), NOW)
    assert [f["message_index"] for f in flags.list_flags("mock-s1")] == [1, 2]


@pytest.mark.parametrize(
    "over",
    [{"role": "system"}, {"kind": "tool_use"}, {"block_position": -1}, {"message_index": -1}],
)
def test_the_checks_refuse_bad_values(isolated_db, over):
    with pytest.raises(sqlite3.IntegrityError):
        _save(_flag(**over), NOW)


def test_a_flag_is_saved_with_its_follow_up_and_first_event(isolated_db):
    follow_up, flag = flags.create_flag(
        _flag(), log_store.NewFollowUp("fix-later", "Crash", note="look"), NOW, session_title="Save work",
        action_id="mock-a1",
    )

    assert flag["follow_up_id"] == follow_up["id"] and flag["note"] == ""
    assert (follow_up["status"], follow_up["note"]) == ("waiting", "look")
    event = log_store.list_events([follow_up["id"]])[follow_up["id"]][0]
    assert (event["kind"], event["how"], event["session_id"], event["session_title"], event["action_id"]) == (
        "flagged", "you", "mock-s1", "Save work", "mock-a1",
    )


def test_a_failed_flag_insert_leaves_no_follow_up_or_event(isolated_db):
    first = _save(_flag(index=1))

    with pytest.raises(sqlite3.IntegrityError):  # the message is already flagged: the second insert fails
        _save(_flag(index=1), LATER)

    assert [f["id"] for f in log_store.list_follow_ups()] == [first["follow_up_id"]]
    assert list(log_store.list_events([first["follow_up_id"], first["follow_up_id"] + 1])) == [first["follow_up_id"]]


def test_flags_are_listed_by_follow_up_and_it_cannot_be_deleted(isolated_db):
    flag = _save(_flag())

    assert flags.list_by_follow_ups([flag["follow_up_id"], 999]) == {flag["follow_up_id"]: [flag]}
    assert flags.list_by_follow_ups([]) == {}
    with connection.connect_history() as conn, pytest.raises(sqlite3.IntegrityError):
        conn.execute("DELETE FROM follow_ups WHERE id = ?", (flag["follow_up_id"],))
