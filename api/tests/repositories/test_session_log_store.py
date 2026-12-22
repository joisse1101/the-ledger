"""The session-log tables in history.db."""

import sqlite3
import threading

import pytest

from app.repositories import message_flag_store, session_log_store as store
from app.repositories.db import connection, paths, snapshot

LOG_TABLES = {"checkpoints", "handovers", "handover_failures", "flagged_issues", "issue_sessions"}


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


def test_a_card_bookmark_is_a_flag_and_not_an_issue(isolated_db):
    bug = store.create_issue("issue", "Bug", "d", "example/repo", "2024-01-01T10:00:00+00:00")
    flag = store.create_issue("bookmark", "Look later", "", "", "2024-01-02T10:00:00+00:00")
    written = store.create_issue("bookmark", "Filed", "", "r", "2024-01-03T10:00:00+00:00", "https://example.com/issues/3")
    store.link_session(flag["id"], "mock-s1", "found", "2024-01-02T10:00:00+00:00")
    assert [i["id"] for i in store.list_issues()] == [written["id"], bug["id"]]
    assert [i["id"] for i in store.list_issues(session_id="mock-s1")] == []
    assert store.open_flag_counts(["mock-s1"]) == {"mock-s1": 1}  # still counted as a flag


def test_issues_links_and_open_flag_counts(isolated_db):
    one = store.create_issue("issue", "Bug", "d", "example/repo", "2024-01-01T10:00:00+00:00")
    two = store.create_issue("bookmark", "Look later", "", "", "2024-01-02T10:00:00+00:00")
    store.link_session(one["id"], "mock-s1", "found", "2024-01-01T10:00:00+00:00")
    store.link_session(one["id"], "mock-s1", "working", "2024-01-03T10:00:00+00:00")  # ignored: first link stays
    store.link_session(one["id"], "mock-s2", "working", "2024-01-03T10:00:00+00:00")
    store.link_session(two["id"], "mock-s1", "found", "2024-01-02T10:00:00+00:00")
    links = store.issue_links([one["id"]])[one["id"]]
    assert [(l["session_id"], l["role"]) for l in links] == [("mock-s1", "found"), ("mock-s2", "working")]
    assert store.open_flag_counts(["mock-s1", "mock-s2"]) == {"mock-s1": 2, "mock-s2": 1}
    store.update_issue(two["id"], "2024-01-04T10:00:00+00:00", "closed", None)
    assert store.open_flag_counts(["mock-s1"]) == {"mock-s1": 1}
    assert [i["id"] for i in store.list_issues()] == [two["id"], one["id"]]
    assert [i["id"] for i in store.list_issues(status="open")] == [one["id"]]
    assert [i["id"] for i in store.list_issues(session_id="mock-s2")] == [one["id"]]


NOW = "2024-01-01T10:00:00+00:00"


def _message_flag(session_id, index, **over):
    fields = dict(
        session_id=session_id, entry_uuid=f"mock-u{index}", block_position=0, message_index=index,
        role="assistant", kind="text", message_at=NOW, excerpt="text of the message", note="",
    )
    fields.update(over)
    return message_flag_store.NewMessageFlag(**fields)


def test_a_bookmarked_message_counts_once(isolated_db):
    message_flag_store.create_flag(_message_flag("mock-s1", 0), NOW)
    assert store.open_flag_counts(["mock-s1", "mock-s2"]) == {"mock-s1": 1}


def test_a_flagged_message_filed_as_an_issue_counts_once(isolated_db):
    new_issue = message_flag_store.NewIssue("Bug", "", "example/repo", "https://example.com/issues/1")
    message_flag_store.create_issue_with_flag(new_issue, _message_flag("mock-s1", 0), NOW)
    assert store.open_flag_counts(["mock-s1"]) == {"mock-s1": 1}


def test_a_resolved_issue_does_not_remove_the_flag_that_made_it(isolated_db):
    new_issue = message_flag_store.NewIssue("Bug", "", "example/repo", "https://example.com/issues/1")
    issue, _ = message_flag_store.create_issue_with_flag(new_issue, _message_flag("mock-s1", 0), NOW)
    store.update_issue(issue["id"], "2024-01-02T10:00:00+00:00", "closed", None)
    assert store.open_flag_counts(["mock-s1"]) == {"mock-s1": 1}


def test_messages_and_open_issues_add_up_without_counting_a_problem_twice(isolated_db):
    new_issue = message_flag_store.NewIssue("From a message", "", "example/repo", "https://example.com/issues/1")
    message_flag_store.create_issue_with_flag(new_issue, _message_flag("mock-s1", 0), NOW)
    message_flag_store.create_flag(_message_flag("mock-s1", 1), NOW)
    card_issue = store.create_issue("issue", "From the card", "", "", NOW)
    store.link_session(card_issue["id"], "mock-s1", "found", NOW)
    closed = store.create_issue("issue", "Done", "", "", NOW)
    store.link_session(closed["id"], "mock-s1", "found", NOW)
    store.update_issue(closed["id"], NOW, "closed", None)
    assert store.open_flag_counts(["mock-s1"]) == {"mock-s1": 3}


def test_a_flag_in_another_session_does_not_hide_this_sessions_open_issue(isolated_db):
    issue = store.create_issue("issue", "Shared", "", "", NOW)
    store.link_session(issue["id"], "mock-s1", "found", NOW)
    message_flag_store.create_flag(_message_flag("mock-s2", 0), NOW, issue_id=issue["id"])
    assert store.open_flag_counts(["mock-s1", "mock-s2"]) == {"mock-s1": 1, "mock-s2": 1}


def test_update_issue_keeps_unset_fields(isolated_db):
    issue = store.create_issue("issue", "Bug", "", "", "2024-01-01T10:00:00+00:00", "https://example.com/1")
    store.update_issue(issue["id"], "2024-01-02T00:00:00+00:00", "written", None)
    row = store.get_issue(issue["id"])
    assert row["status"] == "written" and row["issue_url"] == "https://example.com/1"
    assert row["updated_at"].startswith("2024-01-02")


def test_issue_statuses_are_the_five_current_words():
    assert store.ISSUE_STATUSES == ("open", "handed-over", "resumed", "written", "closed")


LINKED_TABLES = (
    "flagged_issues", "issue_sessions", "handovers", "message_flags", "checkpoint_flags", "notes", "issue_events",
)

# `flagged_issues` as it shipped before the status CHECK.
OLDER_FLAGGED_ISSUES = (
    "CREATE TABLE flagged_issues (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, title TEXT NOT NULL,"
    " description TEXT NOT NULL DEFAULT '', repo TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open',"
    " created_at TEXT NOT NULL, updated_at TEXT NOT NULL, issue_url TEXT NOT NULL DEFAULT '')"
)


def _raw_history():
    """A plain connection: it runs no schema code and leaves foreign keys off."""
    conn = sqlite3.connect(paths.history_db_path())
    conn.row_factory = sqlite3.Row
    return conn


def _make_older_store(monkeypatch, statuses):
    """A store written before the status CHECK, with one issue per status (ids from 1)."""
    conn = _raw_history()
    conn.execute("PRAGMA journal_mode = WAL")  # as every version of the app has left a real store
    conn.execute(OLDER_FLAGGED_ISSUES)
    with monkeypatch.context() as patch:
        patch.setattr(connection, "_add_issue_status_check", lambda _: None)
        connection.ensure_history_schema(conn)
        connection.ensure_log_schema(conn)
    for status in statuses:
        conn.execute(
            "INSERT INTO flagged_issues (kind, title, status, created_at, updated_at) VALUES ('issue', 't', ?, ?, ?)",
            (status, NOW, NOW),
        )
    conn.commit()
    conn.close()


def _link_everything_to(issue_id):
    conn = _raw_history()
    conn.execute("INSERT INTO issue_sessions VALUES (?, 'mock-s1', 'found', ?)", (issue_id, NOW))
    conn.execute(
        "INSERT INTO handovers (session_id, created_at, text, issue_id) VALUES ('mock-s1', ?, 'h', ?)",
        (NOW, issue_id),
    )
    conn.execute(
        "INSERT INTO message_flags (session_id, message_index, role, kind, excerpt, issue_id, created_at, updated_at)"
        " VALUES ('mock-s1', 0, 'user', 'text', 'x', ?, ?, ?)",
        (issue_id, NOW, NOW),
    )
    conn.execute(
        "INSERT INTO checkpoint_flags (session_id, excerpt, issue_id, created_at, updated_at)"
        " VALUES ('mock-s1', 'x', ?, ?, ?)",
        (issue_id, NOW, NOW),
    )
    conn.execute(
        "INSERT INTO notes (kind, text, issue_id, created_at, updated_at) VALUES ('log', 'n', ?, ?, ?)",
        (issue_id, NOW, NOW),
    )
    conn.execute(
        "INSERT INTO issue_events (issue_id, kind, how, created_at) VALUES (?, 'resolved', 'you', ?)",
        (issue_id, NOW),
    )
    conn.commit()
    conn.close()


def _dump():
    conn = _raw_history()
    try:
        rows = {t: [dict(r) for r in conn.execute(f"SELECT * FROM {t} ORDER BY rowid")] for t in LINKED_TABLES}
        rows["schema"] = [tuple(r) for r in conn.execute("SELECT name, sql FROM sqlite_master ORDER BY name")]
        rows["sequence"] = sorted(tuple(r) for r in conn.execute("SELECT name, seq FROM sqlite_sequence"))
    finally:
        conn.close()
    return rows


def test_upgrading_an_older_store_keeps_every_row_and_opens_unknown_statuses(isolated_db, monkeypatch):
    _make_older_store(monkeypatch, ["started", "bogus", "written"])
    _link_everything_to(1)
    before = _dump()

    with connection.connect_history() as conn:
        foreign_keys = conn.execute("PRAGMA foreign_keys").fetchone()[0]
    after = _dump()

    assert foreign_keys == 1
    assert [i["status"] for i in after["flagged_issues"]] == ["open", "open", "written"]
    expected = [{**issue, "status": new["status"]} for issue, new in zip(before["flagged_issues"], after["flagged_issues"])]
    assert after["flagged_issues"] == expected
    for table in LINKED_TABLES[1:]:
        assert after[table] == before[table] and len(after[table]) == 1
    with connection.connect_history():
        pass
    assert _dump() == after  # a second open changes nothing


def test_a_failed_upgrade_rolls_back_and_leaves_foreign_keys_on(isolated_db, monkeypatch):
    _make_older_store(monkeypatch, ["started"])
    conn = _raw_history()
    conn.execute(
        "INSERT INTO notes (kind, text, issue_id, created_at, updated_at) VALUES ('log', 'n', 999, ?, ?)", (NOW, NOW)
    )
    conn.commit()
    conn.execute("PRAGMA foreign_keys = ON")
    before = _dump()

    with pytest.raises(sqlite3.IntegrityError, match="missing issue"):
        connection.ensure_log_schema(conn)

    assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1
    assert not conn.in_transaction
    assert _dump() == before
    conn.close()


def test_two_connections_opening_an_older_store_both_succeed_with_foreign_keys_on(isolated_db, monkeypatch):
    _make_older_store(monkeypatch, ["started"])
    real_check, real_rebuild = connection._lacks_status_check, connection._rebuild_flagged_issues
    both_saw_it_older = threading.Barrier(2, timeout=10)
    seen = threading.local()
    rechecks, rebuilds, foreign_keys = [], [], []

    def check(conn):
        lacks = real_check(conn)
        if not hasattr(seen, "first"):  # hold both at the first test, so one must find the upgrade done at the second
            seen.first = True
            both_saw_it_older.wait()
        else:
            rechecks.append(lacks)
        return lacks

    def rebuild(conn):
        rebuilds.append(conn)
        real_rebuild(conn)

    def open_store():
        with connection.connect_history() as conn:
            foreign_keys.append(conn.execute("PRAGMA foreign_keys").fetchone()[0])

    monkeypatch.setattr(connection, "_lacks_status_check", check)
    monkeypatch.setattr(connection, "_rebuild_flagged_issues", rebuild)
    threads = [threading.Thread(target=open_store) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)

    assert foreign_keys == [1, 1]
    assert sorted(rechecks) == [False, True] and len(rebuilds) == 1
    assert _dump()["flagged_issues"][0]["status"] == "open"


@pytest.mark.parametrize("statuses", [["open", "open"], ["open"]], ids=["others left", "only issue"])
def test_upgrading_does_not_reuse_a_deleted_newest_number(isolated_db, monkeypatch, statuses):
    _make_older_store(monkeypatch, statuses)
    deleted_id = len(statuses)
    conn = _raw_history()
    conn.execute("DELETE FROM flagged_issues WHERE id = ?", (deleted_id,))
    conn.commit()
    conn.close()

    created = store.create_issue("issue", "new", "", "", NOW)

    assert created["id"] == deleted_id + 1


@pytest.mark.parametrize("write", [
    "INSERT INTO flagged_issues (kind, title, status, created_at, updated_at) VALUES ('issue', 't', 'started', 'x', 'x')",
    "UPDATE flagged_issues SET status = 'bogus'",
], ids=["insert", "update"])
@pytest.mark.parametrize("older", [False, True], ids=["new store", "upgraded store"])
def test_the_store_refuses_an_unknown_status(isolated_db, monkeypatch, write, older):
    if older:
        _make_older_store(monkeypatch, [])
    store.create_issue("issue", "t", "", "", NOW)
    before = _dump()

    with pytest.raises(sqlite3.IntegrityError), connection.connect_history() as conn:
        conn.execute(write)

    assert _dump() == before


def test_opening_an_older_store_drops_the_unused_portal_table(isolated_db):
    conn = _raw_history()
    conn.execute("CREATE TABLE issue_portal_starts (issue_id INTEGER NOT NULL, portal_id TEXT NOT NULL)")
    conn.commit()
    conn.close()

    with connection.connect_history():
        pass

    assert "issue_portal_starts" not in _tables(paths.history_db_path())


def test_a_handover_failure_is_one_row_per_session_and_clears(isolated_db):
    store.record_handover_failure("mock-s1", "2024-01-01T10:00:00+00:00", "first")
    store.record_handover_failure("mock-s1", "2024-01-01T11:00:00+00:00", "second")
    failures = store.handover_failures(["mock-s1", "mock-s2"])
    assert failures["mock-s1"]["error"] == "second" and "mock-s2" not in failures
    store.clear_handover_failure("mock-s1")
    assert store.handover_failures(["mock-s1"]) == {} and store.handover_failures([]) == {}


def _seed_log(session_id):
    store.add_checkpoint(session_id, "2024-01-01T10:00:00+00:00", "s", "ledger", "ok", None, "")
    store.add_handover(session_id, "2024-01-01T11:00:00+00:00", "p", "text")
    store.record_handover_failure(session_id, "2024-01-01T12:00:00+00:00", "boom")
    issue = store.create_issue("issue", "t", "d", "", "2024-01-01T10:00:00+00:00")
    store.link_session(issue["id"], session_id, "found", "2024-01-01T10:00:00+00:00")
    return issue["id"]


def test_purge_session_removes_its_log_rows_and_only_unlinks_issues(isolated_db):
    issue_id = _seed_log("mock-s1")
    store.add_checkpoint("mock-s2", "2024-01-02T10:00:00+00:00", "other", "ledger", "ok", None, "")

    deleted = store.purge_session("mock-s1")

    assert deleted == {"checkpoints": 1, "handovers": 1, "handover_failures": 1, "issue_sessions": 1}
    assert store.list_checkpoints("mock-s1") == []
    assert store.latest_handover("mock-s1") is None
    assert store.handover_failures(["mock-s1"]) == {}
    assert store.issue_links([issue_id]) == {}
    assert store.get_issue(issue_id) is not None  # the flagged issue itself stays
    assert len(store.list_checkpoints("mock-s2")) == 1  # another session is untouched


def test_purge_session_keeps_its_message_flags_and_their_text(isolated_db):
    new_issue = message_flag_store.NewIssue("Bug", "", "example/repo", "https://example.com/issues/1")
    issue, with_issue = message_flag_store.create_issue_with_flag(
        new_issue, _message_flag("mock-s1", 0, excerpt="kept words", note="my note"), NOW
    )
    bookmark = message_flag_store.create_flag(_message_flag("mock-s1", 1, excerpt="bookmarked words"), NOW)

    deleted = store.purge_session("mock-s1")

    assert "message_flags" not in deleted
    kept = {f["id"]: f for f in message_flag_store.list_flags("mock-s1")}
    assert kept[with_issue["id"]]["excerpt"] == "kept words" and kept[with_issue["id"]]["note"] == "my note"
    assert kept[with_issue["id"]]["issue_id"] == issue["id"]
    assert kept[bookmark["id"]]["excerpt"] == "bookmarked words"
    assert store.issue_links([issue["id"]]) == {}  # the session link goes, the flag and issue stay


def test_purge_session_with_no_rows_is_a_no_op(isolated_db):
    assert store.purge_session("mock-none") == {
        "checkpoints": 0, "handovers": 0, "handover_failures": 0, "issue_sessions": 0,
    }
