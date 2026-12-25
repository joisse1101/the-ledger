"""The upgrade of an older history.db, with its issues, into follow-ups."""

import sqlite3
import threading

import pytest

from app.repositories.db import connection, follow_up_upgrade as upgrade, paths, store_copy

T0, T1, T2, T3 = (f"2026-12-0{day}T10:00:00+00:00" for day in range(1, 5))


def _raw():
    """A plain connection: it runs no schema code and leaves foreign keys off."""
    conn = sqlite3.connect(paths.history_db_path())
    conn.row_factory = sqlite3.Row
    return conn


def _insert(conn, table, **values):
    marks = ", ".join("?" * len(values))
    return conn.execute(f"INSERT INTO {table} ({', '.join(values)}) VALUES ({marks})", list(values.values())).lastrowid


class Older:
    """Builds a store in the shape it had before follow-ups."""

    def __init__(self):
        self.conn = _raw()
        self.conn.execute("PRAGMA journal_mode = WAL")  # as every version of the app has left a real store
        connection.ensure_history_schema(self.conn)
        for statement in upgrade.OLDER_SCHEMA:
            self.conn.execute(statement)
        for name, ddl in upgrade.OLDER_HANDOVER_COLUMNS:
            self.conn.execute(f"ALTER TABLE handovers ADD COLUMN {name} {ddl}")
        self.messages = 0

    def session(self, session_id, title, project="alpha"):
        _insert(self.conn, "transcripts", session_id=session_id, path="mock", cwd="mock", version="1",
                git_branch="main", message_count=1, cost=0, project=project, title=title)

    def issue(self, title="Bug", status="open", kind="issue", description="", url="", **over):
        return _insert(self.conn, "flagged_issues", kind=kind, title=title, description=description, repo="alpha",
                       status=status, created_at=T0, updated_at=T3, issue_url=url, **over)

    def link(self, issue_id, session_id, role="found", at=T0):
        _insert(self.conn, "issue_sessions", issue_id=issue_id, session_id=session_id, role=role, linked_at=at)

    def event(self, issue_id, kind, session_id=None, at=T1, how="you"):
        _insert(self.conn, "issue_events", issue_id=issue_id, kind=kind, how=how, session_id=session_id,
                session_title="Old title" if session_id else "", pointer="h.md" if session_id else "",
                created_at=at)

    def message_flag(self, session_id="mock-s1", issue_id=None, note="", evidence="", at=T1, excerpt="the text"):
        self.messages += 1
        return _insert(self.conn, "message_flags", session_id=session_id, message_index=self.messages, role="user",
                       kind="text", excerpt=excerpt, note=note, evidence_note=evidence, issue_id=issue_id,
                       created_at=at, updated_at=at)

    def checkpoint_flag(self, checkpoint_id, issue_id=None, note="", evidence="", at=T1):
        return _insert(self.conn, "checkpoint_flags", session_id="mock-s1", checkpoint_id=checkpoint_id,
                       excerpt="row text", note=note, evidence_note=evidence, issue_id=issue_id,
                       created_at=at, updated_at=at)

    def handover(self, session_id, issue_id=None, at=T1, pointer="h.md"):
        return _insert(self.conn, "handovers", session_id=session_id, created_at=at, pointer=pointer, text="text",
                       issue_id=issue_id, message_count=7)

    def note(self, kind="log", issue_id=None, text="a note", session_id=None):
        return _insert(self.conn, "notes", kind=kind, text=text, session_id=session_id, issue_id=issue_id,
                       next_action="next", created_at=T1, updated_at=T1)

    def done(self):
        self.conn.commit()
        self.conn.close()


def _open():
    with connection.connect_history() as conn:
        assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1


def _all(table, order="id"):
    conn = _raw()
    try:
        return [dict(row) for row in conn.execute(f"SELECT * FROM {table} ORDER BY {order}")]
    finally:
        conn.close()


def _follow_ups():
    return {row["id"]: row for row in _all("follow_ups")}


def _events(follow_up_id):
    return [(e["kind"], e["how"], e["session_id"]) for e in _all("follow_up_events") if e["follow_up_id"] == follow_up_id]


def _dump(path=None):
    conn = sqlite3.connect(path or paths.history_db_path())
    try:
        return list(conn.iterdump())
    finally:
        conn.close()


def _copy_path():
    return paths.history_db_path().with_name(paths.history_db_path().name + ".before-follow-ups")


def test_each_issue_becomes_a_follow_up_with_its_number_kind_status_and_history(isolated_db):
    old = Older()
    handed, resumed, closed_handover = (old.issue("Resume: x", status) for status in ("handed-over", "resumed", "closed"))
    for issue_id in (handed, resumed, closed_handover):
        old.event(issue_id, "handover_written", "mock-s1", T1, "ledger")
    old.event(resumed, "resumed", "mock-s2", T2, "prompt")
    old.event(closed_handover, "resolved", at=T2)
    open_issue = old.issue()
    old.link(open_issue, "mock-s1")
    picked = old.issue()
    old.link(picked, "mock-s1")
    old.link(picked, "mock-s2", "working", T2)
    filed = old.issue(status="written", url="https://github.com/alice/mock-app/issues/1")
    old.link(filed, "mock-s1")
    closed = old.issue(status="closed")  # resolved before events existed
    bookmark = old.issue(status="open", kind="bookmark")
    old.link(bookmark, "mock-s1", "working")
    reopened = old.issue()
    old.event(reopened, "resolved", at=T1)
    old.event(reopened, "reopened", at=T2)
    unknown = old.issue("Resume: y", status="started")
    old.event(unknown, "handover_written", "mock-s1", T1, "ledger")
    old.event(unknown, "resumed", "mock-s2", T2, "prompt")
    no_event = old.issue("Resume: z", status="resumed")
    old.event(no_event, "handover_written", "mock-s1", T1, "ledger")
    old.done()

    _open()

    rows = _follow_ups()
    assert {i: (r["kind"], r["status"]) for i, r in rows.items()} == {
        handed: ("handover", "waiting"), resumed: ("handover", "done"), closed_handover: ("handover", "done"),
        open_issue: ("fix-later", "waiting"), picked: ("fix-later", "picked-up"), filed: ("fix-later", "waiting"),
        closed: ("fix-later", "done"), bookmark: ("bookmark", "waiting"), reopened: ("fix-later", "waiting"),
        unknown: ("handover", "waiting"), no_event: ("handover", "done"),
    }
    assert rows[filed]["project"] == "alpha"
    assert [(i["follow_up_id"], i["repo_path"], i["issue_number"]) for i in _all("follow_up_issues")] == [
        (filed, "alice/mock-app", 1),
    ]
    assert _events(resumed) == [("handover_written", "ledger", "mock-s1"), ("picked_up", "prompt", "mock-s2")]
    assert _events(open_issue) == [("flagged", "you", "mock-s1")]
    assert _events(picked) == [("flagged", "you", "mock-s1"), ("linked", "hand", "mock-s2")]
    assert _events(closed) == [("flagged", "you", None), ("done", "ledger", None)]
    assert _events(closed_handover)[-1] == ("done", "you", None)
    assert _events(unknown)[-1] == ("reopened", "ledger", None)
    assert _events(no_event)[-1] == ("done", "ledger", None)
    added = [e for e in _all("follow_up_events") if e["follow_up_id"] == no_event][-1]
    assert added["created_at"] == T3
    assert len({e["action_id"] for e in _all("follow_up_events")}) == len(_all("follow_up_events"))


def test_an_issue_with_three_flags_is_one_follow_up_that_keeps_each_flags_note(isolated_db):
    old = Older()
    issue = old.issue(description="what broke")
    old.checkpoint_flag(1, issue, note="x" * 140, evidence="why it matters", at=T1)
    old.checkpoint_flag(2, issue, at=T2)
    old.message_flag(issue_id=issue, note="same", evidence="same", at=T3)
    old.done()

    _open()

    assert _follow_ups()[issue]["note"] == "what broke" and len(_follow_ups()) == 1
    checkpoints = _all("checkpoint_flags")
    assert [f["follow_up_id"] for f in checkpoints] == [issue, issue]
    assert checkpoints[0]["note"] == "x" * 140 + "\n\nwhy it matters" and checkpoints[1]["note"] == ""
    assert [(f["follow_up_id"], f["note"]) for f in _all("message_flags")] == [(issue, "same")]


def test_an_issue_with_one_flag_gives_the_flags_notes_to_the_follow_up(isolated_db):
    old = Older()
    issue = old.issue(description="what broke")
    old.message_flag(issue_id=issue, note="look here", evidence="the cause")
    old.done()

    _open()

    assert _follow_ups()[issue]["note"] == "what broke\n\nlook here\n\nthe cause"
    assert _all("message_flags")[0]["note"] == ""


def test_a_flag_with_no_issue_becomes_a_waiting_bookmark(isolated_db):
    old = Older()
    old.session("mock-s1", "Fix the cache", "beta")
    old.message_flag(note="first line\nsecond line")
    old.checkpoint_flag(None, at=T2)
    old.done()

    _open()

    first, second = _follow_ups().values()
    assert (first["kind"], first["status"], first["title"], first["note"], first["project"]) == (
        "bookmark", "waiting", "first line", "first line\nsecond line", "beta",
    )
    assert (second["title"], second["note"]) == ("row text", "")
    assert _all("message_flags")[0]["follow_up_id"] == first["id"]
    assert _all("checkpoint_flags")[0]["follow_up_id"] == second["id"]
    assert _events(first["id"]) == [("flagged", "you", "mock-s1")]
    assert _all("follow_up_events")[0]["session_title"] == "Fix the cache"


def test_the_latest_handover_without_an_issue_becomes_a_waiting_handover(isolated_db):
    old = Older()
    old.session("mock-s1", "Fix the cache")
    earlier = old.handover("mock-s1", at=T1, pointer="a.md")
    latest = old.handover("mock-s1", at=T2, pointer="b.md")
    issue = old.issue("Resume: x", "handed-over")
    old.event(issue, "handover_written", "mock-s2", T1, "ledger")
    old.handover("mock-s2", issue_id=None, at=T1)
    with_issue = old.handover("mock-s2", issue_id=issue, at=T2)
    old.done()

    _open()

    handovers = {h["id"]: h for h in _all("handovers")}
    made = handovers[latest]["follow_up_id"]
    assert handovers[earlier]["follow_up_id"] is None and handovers[with_issue]["follow_up_id"] == issue
    assert handovers[latest]["message_count"] == 7
    row = _follow_ups()[made]
    assert (row["kind"], row["status"], row["title"]) == ("handover", "waiting", "Fix the cache")
    assert _events(made) == [("handover_written", "ledger", "mock-s1")]
    assert len(_follow_ups()) == 2


def test_an_issue_note_becomes_a_flagged_thought_and_a_tagged_note_stays_tagged(isolated_db):
    old = Older()
    issue = old.issue()
    flagged = old.note("issue", issue)
    tagged = old.note("log", issue)
    plain = old.note("thought")
    old.done()

    _open()

    notes = {n["id"]: n for n in _all("notes")}
    assert (notes[flagged]["kind"], notes[flagged]["follow_up_id"]) == ("thought", None)
    assert (notes[tagged]["kind"], notes[tagged]["follow_up_id"]) == ("log", issue)
    assert notes[plain]["follow_up_id"] is None and notes[flagged]["next_action"] == "next"
    assert [(f["note_id"], f["follow_up_id"]) for f in _all("note_flags")] == [(flagged, issue)]


@pytest.mark.parametrize("left", [0, 1], ids=["only issue", "others left"])
def test_a_deleted_newest_number_is_not_used_again_even_by_the_upgrade(isolated_db, left):
    old = Older()
    for _ in range(left + 1):
        old.issue()
    old.conn.execute("DELETE FROM flagged_issues WHERE id = ?", (left + 1,))
    old.message_flag()  # the upgrade itself makes a follow-up for it
    old.message_flag()
    old.conn.execute("DELETE FROM message_flags WHERE id = 2")
    old.done()

    _open()

    assert max(_follow_ups()) == left + 2
    conn = _raw()
    assert conn.execute("SELECT seq FROM sqlite_sequence WHERE name = 'message_flags'").fetchone()[0] == 2
    conn.close()


def test_the_older_tables_are_gone_and_a_second_start_changes_nothing(isolated_db):
    old = Older()
    old.link(old.issue(), "mock-s1")
    old.done()

    _open()
    after = _dump()
    _open()

    assert _dump() == after
    conn = _raw()
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    conn.close()
    assert not tables & {"flagged_issues", "issue_events", "issue_sessions"}


def test_the_copy_next_to_the_store_holds_the_older_data(isolated_db):
    old = Older()
    old.issue("Kept in the copy")
    old.done()
    before = _dump()

    _open()

    assert _dump(_copy_path()) == before
    assert not list(_copy_path().parent.glob("*.partial"))


def _restore(copy):
    """Put a copy back as the store, the way the wiki says to go back."""
    for suffix in ("-wal", "-shm"):
        paths.history_db_path().with_name(paths.history_db_path().name + suffix).unlink(missing_ok=True)
    paths.history_db_path().write_bytes(copy.read_bytes())


def _copies():
    store = paths.history_db_path()
    return sorted(path.name.removeprefix(store.name) for path in store.parent.glob(store.name + ".before*"))


def test_an_upgrade_of_a_restored_store_saves_its_own_copy(isolated_db):
    old = Older()
    old.issue("First")
    old.done()
    _open()
    first = _copy_path().read_bytes()
    for title in ("Second", "Third"):
        _restore(_copy_path())
        conn = _raw()  # what the older version added before the next upgrade
        conn.execute("UPDATE flagged_issues SET title = ?", (title,))
        conn.commit()
        conn.close()

        _open()

    assert _copies() == [".before-follow-ups", ".before-follow-ups-2", ".before-follow-ups-3"]
    assert _copy_path().read_bytes() == first
    newest = sqlite3.connect(_copy_path().with_name(_copy_path().name + "-3"))
    assert newest.execute("SELECT title FROM flagged_issues").fetchone() == ("Third",)
    newest.close()


def test_an_upgrade_that_keeps_failing_keeps_one_copy(isolated_db, monkeypatch):
    old = Older()
    old.issue()
    old.done()

    def fail(*args):
        raise sqlite3.OperationalError("boom")

    monkeypatch.setattr(upgrade, "_convert_issues", fail)
    for _ in range(3):
        with pytest.raises(sqlite3.OperationalError, match="boom"):
            _open()

    assert _copies() == [".before-follow-ups"]


def test_a_short_note_inside_the_description_is_kept_and_an_exact_repeat_is_not(isolated_db):
    old = Older()
    issue = old.issue(description="not now")
    old.message_flag(issue_id=issue, note="no", evidence="not now")
    old.done()

    _open()

    assert _follow_ups()[issue]["note"] == "not now\n\nno"


def test_links_and_events_of_a_missing_issue_are_dropped_and_counted(isolated_db, logged):
    old = Older()
    old.issue()
    old.link(998, "mock-s1")
    old.link(999, "mock-s2")
    old.event(999, "resolved")
    old.done()

    _open()

    warnings = [line["attributes"] for line in logged if line["attributes"].get("event") == "history.upgrade_orphans_dropped"]
    assert warnings == [{"event": "history.upgrade_orphans_dropped", "links": 2, "events": 1}]
    assert len(_follow_ups()) == 1


def test_filed_links_go_straight_to_linked_issues_so_only_one_copy_is_saved(isolated_db, logged):
    old = Older()
    readable = old.issue(status="written", url="https://github.example.com/alice/mock-app/issues/2")
    unreadable = old.issue(status="written", url="https://example.com/issues/1", description="what broke")
    old.done()

    _open()

    assert [(i["follow_up_id"], i["host"], i["issue_number"]) for i in _all("follow_up_issues")] == [
        (readable, "github.example.com", 2),
    ]
    assert _follow_ups()[unreadable]["note"] == "what broke\n\nGitHub issue: https://example.com/issues/1"
    assert "issue_url" not in _follow_ups()[readable]
    assert _copies() == [".before-follow-ups"]
    warnings = [line["attributes"] for line in logged if line["severity_text"] == "WARNING"]
    assert warnings == [{"event": "history.upgrade_links_unreadable", "links": 1}]


def test_a_handover_issues_title_loses_resume_and_another_issues_does_not(isolated_db):
    old = Older()
    handover = old.issue("Resume: Fix the cache", "handed-over")
    old.event(handover, "handover_written", "mock-s1", T1, "ledger")
    plain = old.issue("Resume: the download")
    old.done()

    _open()

    assert [_follow_ups()[i]["title"] for i in (handover, plain)] == ["Fix the cache", "Resume: the download"]


def test_the_upgraded_handovers_table_is_strict(isolated_db):
    old = Older()
    old.handover("mock-s1")
    old.done()

    _open()

    conn = _raw()
    assert {row["name"]: row["strict"] for row in conn.execute("PRAGMA table_list")}["handovers"] == 1
    conn.close()


def test_a_copy_that_fails_stops_the_upgrade_and_is_logged(isolated_db, monkeypatch):
    old = Older()
    old.issue()
    old.done()
    before = _dump()

    def fail(source, target):
        raise OSError("disk full")

    monkeypatch.setattr(store_copy.os, "replace", fail)
    with pytest.raises(OSError, match="disk full"):
        _open()

    assert _dump() == before
    assert not _copy_path().exists() and not list(_copy_path().parent.glob("*.partial"))


def test_a_failure_halfway_leaves_the_older_data(isolated_db, monkeypatch):
    old = Older()
    issue = old.issue("Resume: x", "handed-over")
    old.event(issue, "handover_written", "mock-s1", T1, "ledger")
    old.message_flag()
    old.done()
    before = _dump()

    def fail(*args):
        raise sqlite3.OperationalError("boom")

    monkeypatch.setattr(upgrade, "_convert_bare_handovers", fail)
    with pytest.raises(sqlite3.OperationalError, match="boom"):
        _open()

    assert _dump() == before
    assert _dump(_copy_path()) == before


def test_a_flag_on_a_missing_issue_rolls_back_and_leaves_foreign_keys_on(isolated_db):
    old = Older()
    old.issue()
    old.note("log", 999)
    old.done()
    before = _dump()
    conn = _raw()
    conn.execute("PRAGMA foreign_keys = ON")

    with pytest.raises(sqlite3.IntegrityError, match="missing issue"):
        connection.ensure_log_schema(conn)

    assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1
    assert not conn.in_transaction
    conn.close()
    assert _dump() == before


def test_a_store_that_lacks_later_tables_and_columns_is_upgraded(isolated_db):
    conn = _raw()
    for statement in upgrade.OLDER_SCHEMA[:1]:
        conn.execute(statement)
    conn.execute(upgrade.OLDER_SCHEMA[2])  # handovers without issue_id and message_count
    conn.execute("CREATE TABLE issue_portal_starts (issue_id INTEGER NOT NULL, portal_id TEXT NOT NULL)")
    _insert(conn, "flagged_issues", kind="issue", title="Old bug", created_at=T0, updated_at=T0)
    _insert(conn, "handovers", session_id="mock-s1", created_at=T1, text="kept")
    conn.commit()
    conn.close()

    _open()

    assert [r["title"] for r in _follow_ups().values()] == ["Old bug", "mock-s1"]
    assert _all("handovers")[0]["text"] == "kept"
    conn = _raw()
    assert not conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'issue_portal_starts'").fetchone()
    conn.close()


def test_two_connections_opening_an_older_store_upgrade_it_once(isolated_db, monkeypatch):
    old = Older()
    old.issue()
    old.done()
    real_check, real_upgrade = upgrade._is_older, upgrade._upgrade
    both_saw_it_older = threading.Barrier(2, timeout=10)
    seen = threading.local()
    upgrades, failures = [], []

    def check(conn):
        older = real_check(conn)
        if not hasattr(seen, "first"):  # hold both at the first test, so one must find the upgrade done at the second
            seen.first = True
            both_saw_it_older.wait()
        return older

    def run(conn, create_tables):
        upgrades.append(conn)
        real_upgrade(conn, create_tables)

    def open_store():
        try:
            _open()
        except Exception as err:  # a thread's exception would not fail the test by itself
            failures.append(err)

    monkeypatch.setattr(upgrade, "_is_older", check)
    monkeypatch.setattr(upgrade, "_upgrade", run)
    threads = [threading.Thread(target=open_store) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)

    assert not failures and len(upgrades) == 1
    assert len(_follow_ups()) == 1


def test_an_older_app_run_after_the_upgrade_does_not_upgrade_again(isolated_db):
    old = Older()
    old.message_flag()
    old.issue()
    old.done()
    _open()
    flags = _all("message_flags")
    conn = _raw()
    conn.execute(upgrade.OLDER_SCHEMA[0])  # what an older version creates when it opens the store
    conn.commit()
    conn.close()

    _open()

    assert _all("message_flags") == flags
