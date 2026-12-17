"""The session-log tables in history.db."""

import sqlite3

from app.repositories import session_log_store as store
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


def test_update_issue_keeps_unset_fields(isolated_db):
    issue = store.create_issue("issue", "Bug", "", "", "2024-01-01T10:00:00+00:00", "https://example.com/1")
    store.update_issue(issue["id"], "2024-01-02T00:00:00+00:00", "written", None)
    row = store.get_issue(issue["id"])
    assert row["status"] == "written" and row["issue_url"] == "https://example.com/1"
    assert row["updated_at"].startswith("2024-01-02")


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
    store.add_portal_start(issue["id"], session_id)
    return issue["id"]


def test_purge_session_removes_its_log_rows_and_only_unlinks_issues(isolated_db):
    issue_id = _seed_log("mock-s1")
    store.add_checkpoint("mock-s2", "2024-01-02T10:00:00+00:00", "other", "ledger", "ok", None, "")

    deleted = store.purge_session("mock-s1")

    assert deleted == {
        "checkpoints": 1, "handovers": 1, "handover_failures": 1, "issue_sessions": 1, "issue_portal_starts": 1,
    }
    assert store.list_checkpoints("mock-s1") == []
    assert store.latest_handover("mock-s1") is None
    assert store.handover_failures(["mock-s1"]) == {}
    assert store.issue_links([issue_id]) == {}
    assert store.portal_starts() == []
    assert store.get_issue(issue_id) is not None  # the flagged issue itself stays
    assert len(store.list_checkpoints("mock-s2")) == 1  # another session is untouched


def test_purge_session_with_no_rows_is_a_no_op(isolated_db):
    assert store.purge_session("mock-none") == {
        "checkpoints": 0, "handovers": 0, "handover_failures": 0, "issue_sessions": 0, "issue_portal_starts": 0,
    }
