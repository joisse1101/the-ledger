"""The session-log tables in history.db and the follow-up functions of the session log store."""

import sqlite3
import threading

import pytest

from app.repositories import checkpoint_flag_store, message_flag_store, session_log_store as store
from app.repositories.db import connection, paths, snapshot

LOG_TABLES = {"checkpoints", "handovers", "handover_failures", "follow_ups", "follow_up_events"}


def _tables(path):
    conn = sqlite3.connect(path)
    try:
        return {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    finally:
        conn.close()


def test_log_tables_are_in_history_db_only(isolated_db):
    with connection.connect_history():
        pass
    with connection.connect():
        pass
    assert LOG_TABLES <= _tables(paths.history_db_path())
    assert not LOG_TABLES & _tables(paths.db_path())


def test_existing_history_db_is_upgraded_and_keeps_rows(isolated_db):
    legacy = sqlite3.connect(paths.history_db_path())
    legacy.execute("CREATE TABLE marker (x TEXT)")
    legacy.execute("INSERT INTO marker VALUES ('kept')")
    legacy.commit()
    legacy.close()
    store.add_checkpoint("mock-s1", "2024-01-01T10:00:00+00:00", "hi", "ledger", "ok", None, "")
    conn = sqlite3.connect(paths.history_db_path())
    assert conn.execute("SELECT x FROM marker").fetchone() == ("kept",)
    conn.close()


def test_log_rows_survive_a_snapshot_rebuild(isolated_db):
    store.add_checkpoint("mock-s1", "2024-01-01T10:00:00+00:00", "hi", "ledger", "ok", 4, "")
    snapshot.refresh()
    snapshot.refresh()
    assert [c["summary"] for c in store.list_checkpoints("mock-s1")] == ["hi"]


def test_checkpoints_list_newest_first_and_stats(isolated_db):
    store.add_checkpoint("mock-s1", "2024-01-01T10:00:00+00:00", "first", "ledger", "ok", 1, "")
    store.add_checkpoint("mock-s1", "2024-01-01T11:00:00+00:00", "second", "session", "ok", None, "")
    store.add_checkpoint("mock-s2", "2024-01-01T09:00:00+00:00", "", "ledger", "failed", None, "boom")
    assert [c["summary"] for c in store.list_checkpoints("mock-s1")] == ["second", "first"]
    stats = store.checkpoint_stats(["mock-s1", "mock-s2", "mock-none"])
    assert stats["mock-s1"]["count"] == 2 and stats["mock-s1"]["latest"]["summary"] == "second"
    assert stats["mock-s2"]["latest"]["error"] == "boom"
    assert "mock-none" not in stats
    assert store.checkpoint_stats([]) == {}


def test_latest_handover_wins(isolated_db):
    assert store.latest_handover("mock-s1") is None
    store.add_handover("mock-s1", "2024-01-01T10:00:00+00:00", "/m/a.md", "old")
    store.add_handover("mock-s1", "2024-01-01T12:00:00+00:00", "/m/b.md", "new")
    assert store.latest_handover("mock-s1")["text"] == "new"
    assert store.latest_handovers(["mock-s1"])["mock-s1"]["pointer"] == "/m/b.md"


NOW = "2024-01-01T10:00:00+00:00"
LATER = "2024-01-02T10:00:00+00:00"


def _status_of(follow_up, events):
    """A stand-in for the domain's replay: the store only stores the status it is given."""
    kinds = [e["kind"] for e in events]
    last = kinds[-1]
    return {"picked_up": "done", "linked": "picked-up", "done": "done"}.get(last, "waiting")


def _event(kind="flagged", session_id="mock-s1", how="you", **over):
    return store.NewEvent(kind, how, session_id, **over)


def _follow_up(kind="fix-later", title="Bug", at=NOW, session_id="mock-s1", **over):
    return store.create_follow_up(store.NewFollowUp(kind, title, **over), _event(session_id=session_id), at)


def _handed_over(session_id="mock-s1"):
    handover = store.add_handover(session_id, NOW, "h.md", "text", 5)
    event = store.NewEvent("handover_written", "ledger", session_id, "x", "h.md")
    return handover, store.create_handover_follow_up(
        store.NewFollowUp("handover", "Resume: x", project="alpha"), handover["id"], event, NOW
    )


def _message_flag(session_id="mock-s1", index=0):
    return message_flag_store.NewMessageFlag(
        session_id=session_id, entry_uuid=f"mock-u{index}", block_position=0, message_index=index,
        role="assistant", kind="text", message_at=NOW, excerpt="text of the message",
    )


def _flag_message(session_id="mock-s1", index=0, kind="bookmark"):
    return message_flag_store.create_flag(
        _message_flag(session_id, index), store.NewFollowUp(kind, "Look later"), NOW
    )


def _events(follow_up_id):
    return store.list_events([follow_up_id])[follow_up_id]


def test_a_new_follow_up_is_waiting_with_its_first_event(isolated_db):
    row = _follow_up(note="look", project="alpha", title="Bug")

    assert (row["status"], row["kind"], row["note"], row["project"]) == ("waiting", "fix-later", "look", "alpha")
    assert [(e["kind"], e["session_id"], e["undone_at"]) for e in _events(row["id"])] == [("flagged", "mock-s1", None)]
    assert store.get_follow_up(row["id"]) == row and store.get_follow_up(999) is None


def test_a_failed_event_insert_leaves_no_follow_up(isolated_db):
    with pytest.raises(sqlite3.IntegrityError):  # a null session title breaks the NOT NULL
        store.create_follow_up(store.NewFollowUp("bookmark", "t"), _event(session_title=None), NOW)

    assert store.list_follow_ups() == []


def test_a_handover_follow_up_is_saved_with_its_event_and_link(isolated_db):
    handover, row = _handed_over()

    saved = store.latest_handover("mock-s1")
    assert saved["follow_up_id"] == row["id"] and saved["open"] is True and saved["message_count"] == 5
    assert (saved["follow_up_title"], saved["follow_up_status"]) == ("Resume: x", "waiting")
    assert store.latest_handover_of_follow_up(row["id"])["id"] == handover["id"]


def test_a_failed_handover_follow_up_leaves_the_handover_unlinked(isolated_db):
    handover = store.add_handover("mock-s1", NOW, "h.md", "text")

    with pytest.raises(sqlite3.IntegrityError):
        store.create_handover_follow_up(
            store.NewFollowUp("handover", "t"), handover["id"], _event("handover_written", session_id=None), NOW
        )

    assert store.list_follow_ups() == [] and store.latest_handover("mock-s1")["follow_up_id"] is None


def test_an_added_event_stores_the_replayed_status_and_closes_the_handover(isolated_db):
    _, row = _handed_over()
    store.add_handover("mock-s2", NOW, "", "no follow-up yet")

    after = store.add_event(row["id"], "mock-a1", _event("picked_up", "mock-s3", "prompt"), LATER, _status_of)

    assert (after["status"], after["updated_at"]) == ("done", LATER)
    assert store.latest_handover("mock-s1")["open"] is False
    assert store.latest_handover("mock-s2")["open"] is True


def test_an_event_can_link_a_newer_handover_to_the_follow_up(isolated_db):
    _, row = _handed_over()
    newer = store.add_handover("mock-s1", LATER, "h-2.md", "newer")

    store.add_event(row["id"], "mock-a1", _event("handover_written", how="ledger"), LATER, _status_of,
                    handover_id=newer["id"])

    assert store.latest_handover_of_follow_up(row["id"])["id"] == newer["id"]


def test_undo_marks_the_actions_events_and_restates_the_status(isolated_db):
    _, row = _handed_over()
    store.add_event(row["id"], "mock-a1", _event("picked_up", "mock-s2", "prompt"), LATER, _status_of)

    after = store.undo_action(row["id"], "mock-a1", LATER, _status_of, message_count=9)

    assert after["status"] == "waiting"
    undone = _events(row["id"])[-1]
    assert (undone["undone_at"], undone["message_count"]) == (LATER, 9)
    assert store.undo_action(row["id"], "mock-a1", LATER, _status_of) is None  # already undone


def test_undo_of_a_link_also_takes_back_a_later_done(isolated_db):
    row = _follow_up()
    store.add_event(row["id"], "mock-link", _event("linked", "mock-s2", "hand"), NOW, _status_of)
    store.add_event(row["id"], "mock-done", _event("done", None), NOW, _status_of)

    assert store.undo_action(row["id"], "mock-link", LATER, _status_of)["status"] == "waiting"
    assert [e["undone_at"] is None for e in _events(row["id"])] == [True, False, False]


def test_undo_of_done_keeps_the_link(isolated_db):
    row = _follow_up()
    store.add_event(row["id"], "mock-link", _event("linked", "mock-s2", "hand"), NOW, _status_of)
    store.add_event(row["id"], "mock-done", _event("done", None), NOW, _status_of)

    assert store.undo_action(row["id"], "mock-done", LATER, _status_of)["status"] == "picked-up"


@pytest.mark.parametrize("action_id", ["mock-old", "mock-unknown"])
def test_undo_refuses_what_cannot_be_undone_and_changes_nothing(isolated_db, action_id):
    row = _follow_up()
    store.add_event(row["id"], "mock-old", _event("done", None), NOW, _status_of)
    store.add_event(row["id"], "mock-reopen", _event("reopened", None), NOW, _status_of)
    before = (store.get_follow_up(row["id"]), _events(row["id"]))

    assert store.undo_action(row["id"], action_id, LATER, _status_of) is None
    assert (store.get_follow_up(row["id"]), _events(row["id"])) == before


def test_undo_of_the_newest_reopen_takes_it_back(isolated_db):
    row = _follow_up()
    store.add_event(row["id"], "mock-done", _event("done", None), NOW, _status_of)
    store.add_event(row["id"], "mock-reopen", _event("reopened", None), NOW, _status_of)

    assert store.undo_action(row["id"], "mock-reopen", LATER, _status_of)["status"] == "done"


def _undone_link():
    row = _follow_up()
    store.add_event(row["id"], "mock-link", _event("linked", "mock-s2", "hand"), NOW, _status_of)
    store.add_event(row["id"], "mock-done", _event("done", None), NOW, _status_of)
    store.undo_action(row["id"], "mock-link", NOW, _status_of, message_count=9)
    return row


def test_restore_puts_back_the_link_and_the_done_the_undo_took(isolated_db):
    row = _undone_link()

    after = store.restore_action(row["id"], "mock-link", LATER, _status_of)

    assert (after["status"], after["updated_at"]) == ("done", LATER)
    assert [(e["undone_at"], e["message_count"]) for e in _events(row["id"])] == [(None, None)] * 3
    assert store.restore_action(row["id"], "mock-link", LATER, _status_of) is None  # not undone
    assert store.undo_action(row["id"], "mock-link", LATER, _status_of)["status"] == "waiting"


def test_restore_is_refused_after_a_newer_step_with_the_same_timestamp(isolated_db):
    row = _undone_link()
    store.add_event(row["id"], "mock-other", _event("linked", "mock-s3", "hand"), NOW, _status_of)
    before = (store.get_follow_up(row["id"]), _events(row["id"]))

    assert store.restore_action(row["id"], "mock-link", NOW, _status_of) is None
    assert (store.get_follow_up(row["id"]), _events(row["id"])) == before


def test_restore_is_refused_after_a_newer_undo_with_the_same_timestamp(isolated_db):
    row = _follow_up()
    store.add_event(row["id"], "mock-link", _event("linked", "mock-s2", "hand"), NOW, _status_of)
    store.add_event(row["id"], "mock-done", _event("done", None), NOW, _status_of)
    store.undo_action(row["id"], "mock-done", NOW, _status_of)
    store.undo_action(row["id"], "mock-link", NOW, _status_of)
    assert store.restore_action(row["id"], "mock-link", NOW, _status_of)["status"] == "picked-up"
    assert [e["kind"] for e in _events(row["id"]) if not e["undone_at"]] == ["flagged", "linked"]
    store.undo_action(row["id"], "mock-link", NOW, _status_of)
    store.add_event(row["id"], "mock-done-2", _event("done", None), NOW, _status_of)
    store.undo_action(row["id"], "mock-done-2", NOW, _status_of)

    assert store.restore_action(row["id"], "mock-link", NOW, _status_of) is None


@pytest.mark.parametrize("action_id", ["mock-done", "mock-unknown"])
def test_restore_refuses_what_is_not_an_undone_link_or_pickup(isolated_db, action_id):
    row = _undone_link()

    assert store.restore_action(row["id"], action_id, LATER, _status_of) is None


def _drop_restorable_column():
    """Leaves the store as the change before Restore made it."""
    conn = sqlite3.connect(paths.history_db_path())
    with conn:
        conn.execute("ALTER TABLE follow_up_events DROP COLUMN is_restorable")
    conn.close()


def test_an_older_store_gets_the_column_and_its_undone_events_cannot_be_restored(isolated_db):
    row = _undone_link()
    _drop_restorable_column()

    for _ in range(2):
        assert [e["is_restorable"] for e in _events(row["id"])] == [0, 0, 0]

    assert store.restore_action(row["id"], "mock-link", LATER, _status_of) is None


def test_two_connections_can_add_the_column_at_once(isolated_db):
    row = _follow_up()
    _drop_restorable_column()
    start, failures = threading.Barrier(2), []

    def open_store():
        start.wait()
        try:
            store.get_follow_up(row["id"])
        except sqlite3.Error as err:
            failures.append(err)

    threads = [threading.Thread(target=open_store) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert failures == [] and [e["is_restorable"] for e in _events(row["id"])] == [0]


def test_update_keeps_unset_fields(isolated_db):
    row = _follow_up(note="n")

    after = store.update_follow_up(row["id"], LATER, issue_url="https://example.com/issues/1")

    assert (after["title"], after["note"], after["issue_url"], after["updated_at"]) == (
        "Bug", "n", "https://example.com/issues/1", LATER,
    )


def test_follow_ups_list_newest_first_by_status_kind_and_session(isolated_db):
    bug = _follow_up()
    mark = _follow_up("bookmark", "Later", LATER, "mock-s2")
    _, handover = _handed_over("mock-s3")
    store.add_event(handover["id"], "mock-a1", _event("picked_up", "mock-s1", "prompt"), LATER, _status_of)

    ids = lambda **filters: [f["id"] for f in store.list_follow_ups(**filters)]
    assert ids() == [mark["id"], handover["id"], bug["id"]]
    assert ids(status="done") == [handover["id"]]
    assert ids(kind="bookmark") == [mark["id"]]
    assert sorted(ids(session_id="mock-s1")) == sorted([bug["id"], handover["id"]])
    assert ids(session_id="mock-s3") == [handover["id"]]
    store.undo_action(handover["id"], "mock-a1", LATER, _status_of)
    assert ids(session_id="mock-s1") == [bug["id"]]


def test_a_follow_up_is_listed_for_the_session_of_its_flag(isolated_db):
    row, _ = _flag_message("mock-s4")

    assert [f["id"] for f in store.list_follow_ups(session_id="mock-s4")] == [row["id"]]


def test_the_handover_follow_ups_a_session_continued_leave_out_written_and_undone_ones(isolated_db):
    _, row = _handed_over()
    store.add_event(row["id"], "mock-a1", _event("picked_up", "mock-s2", "prompt"), LATER, _status_of)

    assert store.handover_follow_ups_continued_by(["mock-s1", "mock-s2"]) == [row["id"]]
    assert store.handover_follow_ups_continued_by(["mock-s1"]) == []
    assert store.handover_follow_ups_continued_by([]) == []

    store.undo_action(row["id"], "mock-a1", LATER, _status_of)
    assert store.handover_follow_ups_continued_by(["mock-s2"]) == []


def test_flag_counts_add_flags_and_follow_ups_on_the_session_once_each(isolated_db):
    _flag_message("mock-s1", 0)
    checkpoint_flag_store.create_flag(
        checkpoint_flag_store.NewCheckpointFlag("mock-s1", 1, NOW, "row"), store.NewFollowUp("fix-later", "f"), NOW
    )
    on_session = _follow_up("bookmark")
    _handed_over()

    assert store.open_flag_counts(["mock-s1", "mock-s2"]) == {"mock-s1": 3}

    store.add_event(on_session["id"], "mock-a1", _event("done", None), LATER, _status_of)
    assert store.open_flag_counts(["mock-s1"]) == {"mock-s1": 2}


def test_a_flag_counts_even_once_its_follow_up_is_done(isolated_db):
    row, _ = _flag_message()
    store.add_event(row["id"], "mock-a1", _event("done", None), LATER, _status_of)

    assert store.open_flag_counts(["mock-s1"]) == {"mock-s1": 1}


def test_a_handover_failure_is_one_row_per_session_and_clears(isolated_db):
    store.record_handover_failure("mock-s1", "2024-01-01T10:00:00+00:00", "first")
    store.record_handover_failure("mock-s1", "2024-01-01T11:00:00+00:00", "second")
    failures = store.handover_failures(["mock-s1", "mock-s2"])
    assert failures["mock-s1"]["error"] == "second" and "mock-s2" not in failures
    store.clear_handover_failure("mock-s1")
    assert store.handover_failures(["mock-s1"]) == {} and store.handover_failures([]) == {}


def _seed_log(session_id):
    store.add_checkpoint(session_id, NOW, "s", "ledger", "ok", None, "")
    _, row = _handed_over(session_id)
    store.record_handover_failure(session_id, NOW, "boom")
    return row["id"]


def test_purge_session_removes_its_log_rows_and_keeps_follow_ups_and_flags(isolated_db):
    follow_up_id = _seed_log("mock-s1")
    flagged, flag = _flag_message("mock-s1")
    store.add_checkpoint("mock-s2", LATER, "other", "ledger", "ok", None, "")

    deleted = store.purge_session("mock-s1")

    assert deleted == {"checkpoints": 1, "handovers": 1, "handover_failures": 1}
    assert store.list_checkpoints("mock-s1") == [] and store.latest_handover("mock-s1") is None
    assert store.handover_failures(["mock-s1"]) == {}
    assert message_flag_store.get_flag(flag["id"]) == flag
    assert _events(follow_up_id)[0]["session_title"] == "x" and _events(follow_up_id)[0]["pointer"] == "h.md"
    assert {f["id"] for f in store.list_follow_ups()} == {follow_up_id, flagged["id"]}
    assert len(store.list_checkpoints("mock-s2")) == 1


def test_purge_session_with_no_rows_is_a_no_op(isolated_db):
    assert store.purge_session("mock-none") == {"checkpoints": 0, "handovers": 0, "handover_failures": 0}


def _drop_source_column():
    """Leaves the store as the change before a session's own handover made it, with one handover in it."""
    store.add_handover("mock-s1", "2024-01-01T10:00:00+00:00", "handover-mock.md", "kept text", 3)
    conn = sqlite3.connect(paths.history_db_path())
    with conn:
        conn.execute("ALTER TABLE handovers DROP COLUMN source")
    conn.close()


def test_an_older_store_keeps_its_handovers_with_source_ledger_and_a_second_start_changes_nothing(isolated_db):
    _drop_source_column()

    first = store.latest_handover("mock-s1")
    second = store.latest_handover("mock-s1")

    assert (first["source"], first["text"], first["message_count"]) == ("ledger", "kept text", 3)
    assert second == first


def test_a_handover_source_outside_the_two_is_refused(isolated_db):
    with pytest.raises(sqlite3.IntegrityError):
        store.add_handover("mock-s1", "2024-01-01T10:00:00+00:00", "", "text", source="mock-other")


def test_two_connections_can_add_the_source_column_at_once(isolated_db):
    _drop_source_column()
    start, failures = threading.Barrier(2), []

    def open_store():
        start.wait()
        try:
            store.latest_handover("mock-s1")
        except sqlite3.Error as err:
            failures.append(err)

    threads = [threading.Thread(target=open_store) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert failures == [] and store.latest_handover("mock-s1")["source"] == "ledger"


def test_a_message_count_is_set_only_while_it_is_unknown(isolated_db):
    handover = store.add_handover("mock-s1", "2024-01-01T10:00:00+00:00", "", "text", source="session")

    store.set_handover_message_count(handover["id"], 4)
    store.set_handover_message_count(handover["id"], 9)

    assert store.latest_handover("mock-s1")["message_count"] == 4
