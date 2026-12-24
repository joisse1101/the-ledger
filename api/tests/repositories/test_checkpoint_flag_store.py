"""The checkpoint_flags table in history.db and the store over it."""

import sqlite3

import pytest

from app.repositories import checkpoint_flag_store as flags
from app.repositories import session_log_store as log_store
from app.repositories.db import connection, paths

NOW = "2024-01-01T10:00:00+00:00"
LATER = "2024-01-02T10:00:00+00:00"
EXPECTED_INDEXES = {"checkpoint_flags_by_checkpoint", "checkpoint_flags_by_start", "checkpoint_flags_by_follow_up"}


def _flag(session_id="mock-s1", checkpoint_id=1, **over):
    fields = dict(
        session_id=session_id, checkpoint_id=checkpoint_id,
        row_at=NOW, excerpt="did the thing",
    )
    fields.update(over)
    return flags.NewCheckpointFlag(**fields)


def _save(flag, at=NOW):
    """Save `flag` with a follow-up; returns the flag row."""
    return flags.create_flag(flag, log_store.NewFollowUp("bookmark", "Look", note="look"), at)[1]


def _schema(path):
    conn = sqlite3.connect(path)
    try:
        tables = {r[0]: r[1] for r in conn.execute("SELECT name, sql FROM sqlite_master WHERE type = 'table'")}
        indexes = {r[0]: r[1] for r in conn.execute("SELECT name, sql FROM sqlite_master WHERE type = 'index'")}
        strict = {r[1]: r[5] for r in conn.execute("PRAGMA table_list")}
    finally:
        conn.close()
    return tables, indexes, strict


def test_the_table_and_its_partial_unique_indexes_exist(isolated_db):
    with connection.connect_history():
        pass
    tables, indexes, strict = _schema(paths.history_db_path())
    assert strict["checkpoint_flags"] == 1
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
    _save(_flag(checkpoint_id=None), NOW)
    with pytest.raises(sqlite3.IntegrityError):
        _save(_flag(checkpoint_id=None), NOW)
    _save(_flag(session_id="mock-s2", checkpoint_id=None), NOW)  # another session is fine
    assert len(flags.list_flags("mock-s1")) == 1


def test_a_second_flag_on_a_checkpoint_is_refused_but_another_checkpoint_is_fine(isolated_db):
    _save(_flag(checkpoint_id=1), NOW)
    with pytest.raises(sqlite3.IntegrityError):
        _save(_flag(checkpoint_id=1), NOW)
    _save(_flag(checkpoint_id=2), NOW)
    _save(_flag(session_id="mock-s2", checkpoint_id=1), NOW)
    assert len(flags.list_flags("mock-s1")) == 2


def test_the_table_has_no_row_kind_column_and_the_kind_comes_from_the_checkpoint_id(isolated_db):
    started = _save(_flag(checkpoint_id=None), NOW)
    checkpoint = _save(_flag(checkpoint_id=3), NOW)
    assert "row_kind" not in started
    assert (flags.row_kind(started), flags.row_kind(checkpoint)) == ("started", "checkpoint")


def test_read_back_by_id_and_by_row(isolated_db):
    saved = _save(_flag(checkpoint_id=4), NOW)
    started = _save(_flag(checkpoint_id=None), NOW)
    assert saved["created_at"] == NOW
    assert flags.get_flag(saved["id"]) == saved
    assert flags.get_for_row("mock-s1", 4) == saved
    assert flags.get_for_row("mock-s1", None) == started
    assert flags.get_for_row("mock-s1", 5) is None and flags.get_for_row("mock-s2", None) is None


def test_a_failed_flag_insert_leaves_no_follow_up(isolated_db):
    first = _save(_flag())

    with pytest.raises(sqlite3.IntegrityError):  # the row is already flagged: the second insert fails
        _save(_flag(), LATER)

    assert [f["id"] for f in log_store.list_follow_ups()] == [first["follow_up_id"]]
    assert list(log_store.list_events([first["follow_up_id"] + 1])) == []


def test_flags_are_listed_by_follow_up(isolated_db):
    saved = _save(_flag())

    assert flags.list_by_follow_ups([saved["follow_up_id"]]) == {saved["follow_up_id"]: [saved]}
    assert flags.list_by_follow_ups([]) == {}


def test_set_note_changes_the_follow_ups_note(isolated_db):
    saved = _save(_flag())

    changed = flags.set_note(saved["id"], "new", LATER)

    assert changed["note"] == "" and changed["updated_at"] == LATER
    assert log_store.get_follow_up(saved["follow_up_id"])["note"] == "new"
    assert flags.set_note(404, "x", LATER) is None


def test_set_note_on_a_flag_that_shares_its_follow_up_changes_only_the_flag(isolated_db):
    saved = _save(_flag())
    with connection.connect_history() as conn:  # an older issue with several flags, as the upgrade leaves it
        conn.execute(
            "INSERT INTO checkpoint_flags (session_id, checkpoint_id, excerpt, follow_up_id, created_at, updated_at)"
            " VALUES ('mock-s1', 2, 'row', ?, ?, ?)",
            (saved["follow_up_id"], NOW, NOW),
        )

    assert flags.set_note(saved["id"], "mine", LATER)["note"] == "mine"
    assert log_store.get_follow_up(saved["follow_up_id"])["note"] == "look"


def test_a_flag_survives_purging_its_session_and_keeps_its_text(isolated_db):
    saved = _save(_flag())
    log_store.purge_session("mock-s1")
    assert flags.get_flag(saved["id"]) == saved
