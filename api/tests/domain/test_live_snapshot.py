import json
from datetime import datetime, timezone

from app.domain.context.models import LiveContext
from app.repositories import claude_sessions
from app.repositories.claude_sessions import ClaudeSession
from app.domain.live_snapshot import LiveSnapshot


def _session(session_id="s1", pid=1, cwd="/x/proj"):
    return ClaudeSession(
        pid=pid, session_id=session_id, cwd=cwd, name="n", status="busy", kind="interactive",
        entrypoint="cli", version="2.0", started_at=datetime(2026, 1, 1, 9), updated_at=datetime(2026, 1, 1, 10),
        status_updated_at=None, raw={}, project="proj",
    )


class Clock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now


def test_context_carries_size_growth_history_and_formatted_label():
    snapshot = LiveSnapshot(
        load_sessions=lambda: [_session()],
        live_context=lambda sid, cwd: LiveContext(size=394_000, growth=2_100, history=[390_000, 394_000]),
    )
    context = snapshot.get()[0]["context"]
    assert context["size"] == 394_000
    assert context["growth"] == 2_100
    assert context["history"] == [390_000, 394_000]
    assert context["label"].startswith("394k ▲ +2.1k ")


def test_context_is_none_when_unavailable():
    snapshot = LiveSnapshot(load_sessions=lambda: [_session()], live_context=lambda sid, cwd: None)
    assert snapshot.get()[0]["context"] is None


def test_one_failing_context_read_leaves_other_sessions_populated():
    def fake_live_context(session_id, cwd):
        if session_id == "bad":
            raise RuntimeError("unreadable")
        return LiveContext(size=42_000, growth=None, history=[42_000])

    snapshot = LiveSnapshot(
        load_sessions=lambda: [_session("bad", pid=1), _session("good", pid=2)],
        live_context=fake_live_context,
    )
    items = snapshot.get()
    assert [i["session_id"] for i in items] == ["bad", "good"]
    assert items[0]["context"] is None
    assert items[1]["context"]["label"] == "42k"


def test_loader_runs_once_within_ttl_and_again_after_it_expires():
    calls = []
    clock = Clock()

    def loader():
        calls.append(1)
        return [_session()]

    snapshot = LiveSnapshot(load_sessions=loader, live_context=lambda s, c: None, ttl=1.0, clock=clock)
    for _ in range(20):
        snapshot.get()
    assert len(calls) == 1

    clock.now = 0.99
    snapshot.get()
    assert len(calls) == 1

    clock.now = 1.0
    snapshot.get()
    assert len(calls) == 2


def test_live_ids_come_from_the_same_snapshot():
    calls = []

    def loader():
        calls.append(1)
        return [_session("a", pid=1), _session("b", pid=2)]

    snapshot = LiveSnapshot(load_sessions=loader, live_context=lambda s, c: None, clock=Clock())
    snapshot.get()
    assert snapshot.live_ids() == {"a", "b"}
    assert len(calls) == 1


def test_empty_registry():
    snapshot = LiveSnapshot(load_sessions=lambda: [], live_context=lambda s, c: None)
    assert snapshot.get() == []


def test_latest_activity_uses_the_registry_cwd_for_a_live_session():
    seen = []
    stamp = datetime(2026, 1, 1, 12)

    def latest(session_id, cwd):
        seen.append((session_id, cwd))
        return stamp

    snapshot = LiveSnapshot(
        load_sessions=lambda: [_session("s1", cwd="/x/proj")], live_context=lambda s, c: None, latest_activity=latest
    )

    assert snapshot.latest_activity("s1") == stamp
    # The refresh grades the session with the same lookup, so it may be called more than once.
    assert set(seen) == {("s1", "/x/proj")}


def test_live_cwds_lists_the_folder_of_each_live_session():
    snapshot = LiveSnapshot(
        load_sessions=lambda: [_session("a", pid=1, cwd="/x/one"), _session("b", pid=2, cwd="/x/two")],
        live_context=lambda s, c: None,
    )
    assert snapshot.live_cwds() == {"/x/one", "/x/two"}


def test_live_cwds_is_empty_without_live_sessions():
    snapshot = LiveSnapshot(load_sessions=lambda: [], live_context=lambda s, c: None)
    assert snapshot.live_cwds() == set()


def test_latest_activity_is_none_for_a_session_that_is_not_live():
    snapshot = LiveSnapshot(
        load_sessions=lambda: [_session("s1")],
        live_context=lambda s, c: None,
        latest_activity=lambda sid, cwd: datetime(2026, 1, 1),
    )
    assert snapshot.latest_activity("gone") is None


def test_items_carry_git_branch_and_default_to_empty():
    snapshot = LiveSnapshot(
        load_sessions=lambda: [_session("a", pid=1), _session("b", pid=2)],
        live_context=lambda sid, cwd: None,
        git_branches=lambda ids: {"a": "main"},
    )
    assert [i["git_branch"] for i in snapshot.get()] == ["main", ""]


def test_failing_branch_lookup_leaves_the_list_intact():
    def boom(ids):
        raise RuntimeError("snapshot missing")

    snapshot = LiveSnapshot(load_sessions=lambda: [_session()], live_context=lambda sid, cwd: None, git_branches=boom)
    items = snapshot.get()
    assert [i["session_id"] for i in items] == ["s1"]
    assert items[0]["git_branch"] == ""


def _compact_snapshot(now, latest_activity=lambda sid, cwd: None, clock=None):
    return LiveSnapshot(
        load_sessions=lambda: [_session()],
        live_context=lambda sid, cwd: None,
        latest_activity=latest_activity,
        ttl=1.0,
        clock=clock or Clock(),
        now=now,
    )


def test_compact_grade_runs_from_the_start_and_carries_the_anchor():
    snapshot = _compact_snapshot(lambda: datetime(2026, 1, 1, 9, 50).astimezone())
    compact = snapshot.get()[0]["compact"]
    assert compact["state"] == "should"
    assert compact["since"] == datetime(2026, 1, 1, 9).astimezone().astimezone(timezone.utc).isoformat()


def test_a_reopened_session_is_graded_from_its_conversations_start(tmp_path, monkeypatch):
    now = datetime(2026, 1, 1, 10, 50, tzinfo=timezone.utc)
    conversation_start = datetime(2026, 1, 1, 10, 0, tzinfo=timezone.utc)
    reopened_at = datetime(2026, 1, 1, 10, 48, tzinfo=timezone.utc)

    class Transcript:
        session_id = "s1"
        project = title = last_message = first_prompt = ""
        started_at = conversation_start

    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [Transcript()])
    (tmp_path / "1.json").write_text(
        json.dumps({"pid": 1, "sessionId": "s1", "startedAt": reopened_at.timestamp() * 1000}),
        encoding="utf-8",
    )
    snapshot = LiveSnapshot(
        load_sessions=lambda: claude_sessions.load_sessions(tmp_path),
        live_context=lambda sid, cwd: None,
        latest_activity=lambda sid, cwd: None,
        ttl=1.0,
        clock=Clock(),
        now=lambda: now,
    )

    item = snapshot.get()[0]
    assert item["started_at"] == conversation_start.isoformat()
    assert item["compact"]["state"] == "should"


def test_a_later_activity_restarts_the_clock():
    snapshot = _compact_snapshot(
        lambda: datetime(2026, 1, 1, 12, tzinfo=timezone.utc),
        latest_activity=lambda sid, cwd: datetime(2026, 1, 1, 11, 55, tzinfo=timezone.utc),
    )
    assert snapshot.get()[0]["compact"]["state"] == "ok"


def test_a_failing_activity_lookup_falls_back_to_the_start_and_keeps_the_row():
    def broken(sid, cwd):
        raise RuntimeError("unreadable")

    snapshot = _compact_snapshot(lambda: datetime(2026, 1, 1, 12).astimezone(), latest_activity=broken)
    item = snapshot.get()[0]
    assert item["compact"]["state"] == "needs"
    assert item["session_id"] == "s1"


def test_the_grade_moves_on_without_new_activity_once_the_ttl_passes():
    clock = Clock()
    now = [datetime(2026, 1, 1, 9, 44).astimezone()]
    snapshot = _compact_snapshot(lambda: now[0], clock=clock)
    assert snapshot.get()[0]["compact"]["state"] == "ok"
    now[0] = datetime(2026, 1, 1, 9, 46).astimezone()
    clock.now = 2.0
    assert snapshot.get()[0]["compact"]["state"] == "should"


def test_session_with_a_dead_process_is_absent_from_the_list_and_from_is_live_now(tmp_path, monkeypatch):
    registry = tmp_path / "sessions"
    registry.mkdir()
    for pid, session_id in ((1, "dead"), (2, "alive")):
        (registry / f"{pid}.json").write_text(
            json.dumps({"pid": pid, "sessionId": session_id, "cwd": "/x/proj"}), encoding="utf-8"
        )
    monkeypatch.setattr(claude_sessions, "sessions_dir", lambda: registry)
    monkeypatch.setattr(claude_sessions, "load_transcripts", lambda *_: [])

    snapshot = LiveSnapshot(
        is_running=lambda pid: pid == 2, live_context=lambda sid, cwd: None, git_branches=lambda ids: {}
    )

    assert [item["session_id"] for item in snapshot.get()] == ["alive"]
    assert snapshot.is_live_now("alive")
    assert not snapshot.is_live_now("dead")


def _entry(session_id, pid, updated_at, started_at=datetime(2026, 1, 1, 9), name="n"):
    session = _session(session_id, pid=pid)
    session.updated_at = updated_at
    session.started_at = started_at
    session.name = name
    return session


def test_two_entries_with_one_session_id_give_one_item_and_the_newer_entrys_fields_win():
    older = _entry("s1", 1, datetime(2026, 1, 1, 10), name="older")
    newer = _entry("s1", 2, datetime(2026, 1, 1, 11), name="newer")
    snapshot = LiveSnapshot(load_sessions=lambda: [newer, older], live_context=lambda s, c: None)

    items = snapshot.get()

    assert len(items) == 1
    assert items[0]["name"] == "newer"
    assert items[0]["pid"] == 2
    assert snapshot.live_ids() == {"s1"}


def test_the_newer_entry_wins_whatever_order_the_registry_lists_them_in():
    older = _entry("s1", 1, datetime(2026, 1, 1, 10), name="older")
    newer = _entry("s1", 2, datetime(2026, 1, 1, 11), name="newer")
    snapshot = LiveSnapshot(load_sessions=lambda: [older, newer], live_context=lambda s, c: None)

    assert snapshot.get()[0]["name"] == "newer"


def test_equal_updates_fall_back_to_the_later_start_then_the_higher_pid():
    same = datetime(2026, 1, 1, 10)
    by_start = LiveSnapshot(
        load_sessions=lambda: [_entry("s1", 9, same, datetime(2026, 1, 1, 8)), _entry("s1", 3, same, datetime(2026, 1, 1, 9))],
        live_context=lambda s, c: None,
    )
    by_pid = LiveSnapshot(
        load_sessions=lambda: [_entry("s1", 3, same), _entry("s1", 9, same)], live_context=lambda s, c: None
    )

    assert by_start.get()[0]["pid"] == 3
    assert by_pid.get()[0]["pid"] == 9


def test_an_entry_with_no_update_time_counts_as_the_oldest():
    snapshot = LiveSnapshot(
        load_sessions=lambda: [_entry("s1", 9, None), _entry("s1", 1, datetime(2026, 1, 1, 10))],
        live_context=lambda s, c: None,
    )

    assert snapshot.get()[0]["pid"] == 1


def test_merging_keeps_the_newest_first_order_of_the_registry():
    snapshot = LiveSnapshot(
        load_sessions=lambda: [_session("a", pid=1), _session("b", pid=2), _session("a", pid=3)],
        live_context=lambda s, c: None,
    )

    assert [i["session_id"] for i in snapshot.get()] == ["a", "b"]


def test_on_refresh_sees_one_record_for_a_merged_session():
    seen = []
    snapshot = LiveSnapshot(
        load_sessions=lambda: [_session("s1", pid=1), _session("s1", pid=2)],
        live_context=lambda s, c: None,
        on_refresh=seen.append,
    )

    snapshot.get()

    assert [[r.session_id for r in batch] for batch in seen] == [["s1"]]


def test_a_merged_item_lists_every_pid_winner_first_and_a_single_one_lists_one():
    older = _entry("s1", 1, datetime(2026, 1, 1, 10))
    newer = _entry("s1", 2, datetime(2026, 1, 1, 11))
    snapshot = LiveSnapshot(
        load_sessions=lambda: [older, newer, _session("solo", pid=7)], live_context=lambda s, c: None
    )

    items = {i["session_id"]: i for i in snapshot.get()}

    assert items["s1"]["pids"] == [2, 1]
    assert items["s1"]["pid"] == 2
    assert items["solo"]["pids"] == [7]
    assert items["solo"]["pid"] == 7


NOW = datetime(2026, 1, 1, 12, 0, tzinfo=timezone.utc)


def _quiet_snapshot(status, last_activity, threshold=30, waiting_for=""):
    session = _session()
    session.status = status
    session.waiting_for = waiting_for
    return LiveSnapshot(
        load_sessions=lambda: [session],
        live_context=lambda sid, cwd: None,
        now=lambda: NOW,
        transcript_activity=lambda sid, cwd: last_activity,
        quiet_threshold_minutes=lambda: threshold,
    )


def test_item_carries_the_typed_status_and_the_raw_word():
    item = _quiet_snapshot("shell", None).get()[0]
    assert (item["status"], item["status_raw"], item["status_label"]) == (
        "working-in-background", "shell", "Working in background",
    )


def test_waiting_item_carries_its_reason():
    item = _quiet_snapshot("waiting", None, waiting_for="input needed").get()[0]
    assert (item["status"], item["status_label"], item["waiting_for"]) == ("needs-you", "Asking a question", "input needed")


def test_a_permission_wait_without_a_known_tool_says_needs_decision():
    item = _quiet_snapshot("waiting", None, waiting_for="permission prompt").get()[0]
    assert (item["status"], item["status_label"]) == ("needs-you", "Needs decision")


def test_an_unlisted_registry_word_gives_no_status_but_keeps_the_raw_word():
    item = _quiet_snapshot("sleeping", None).get()[0]
    assert (item["status"], item["status_raw"], item["quiet_minutes"]) == (None, "sleeping", None)


def test_a_silent_working_session_is_quiet_and_counts_up():
    from datetime import timedelta

    item = _quiet_snapshot("busy", NOW - timedelta(minutes=32, seconds=10)).get()[0]
    assert item["quiet_minutes"] == 32


def test_a_session_under_the_threshold_is_not_quiet():
    from datetime import timedelta

    assert _quiet_snapshot("busy", NOW - timedelta(minutes=29)).get()[0]["quiet_minutes"] is None


def test_quiet_follows_the_setting_and_applies_to_background_work():
    from datetime import timedelta

    item = _quiet_snapshot("shell", NOW - timedelta(minutes=10), threshold=5).get()[0]
    assert item["quiet_minutes"] == 10


def test_idle_and_waiting_sessions_are_never_quiet():
    from datetime import timedelta

    old = NOW - timedelta(hours=3)
    assert _quiet_snapshot("idle", old).get()[0]["quiet_minutes"] is None
    assert _quiet_snapshot("waiting", old).get()[0]["quiet_minutes"] is None


def test_no_transcript_means_no_quiet_claim():
    assert _quiet_snapshot("busy", None).get()[0]["quiet_minutes"] is None


def test_a_failing_activity_read_does_not_sink_the_list():
    def boom(sid, cwd):
        raise OSError("gone")

    session = _session()
    snapshot = LiveSnapshot(
        load_sessions=lambda: [session], live_context=lambda sid, cwd: None,
        transcript_activity=boom, quiet_threshold_minutes=lambda: 30,
    )
    assert snapshot.get()[0]["quiet_minutes"] is None


def _idle(updated):
    return ClaudeSession(
        pid=1, session_id="s1", cwd="/x/proj", name="n", status="idle", kind="interactive", entrypoint="cli",
        version="2.0", started_at=datetime(2026, 1, 1, 9), updated_at=updated, status_updated_at=None, raw={},
        project="proj",
    )


def test_an_idle_session_with_a_handover_is_handed_over():
    snapshot = LiveSnapshot(
        load_sessions=lambda: [_idle(datetime(2026, 1, 1, 10, tzinfo=timezone.utc))],
        live_context=lambda sid, cwd: None, transcript_activity=lambda sid, cwd: None,
        handover_times=lambda ids: {"s1": "2026-01-01T10:20:00+00:00"},
    )
    item = snapshot.get()[0]
    assert (item["status"], item["status_label"], item["status_raw"]) == ("handed-over", "Handed over", "idle")


def test_a_handover_stays_open_after_the_session_changed_since_it_was_written():
    snapshot = LiveSnapshot(
        load_sessions=lambda: [_idle(datetime(2026, 1, 1, 11, tzinfo=timezone.utc))],
        live_context=lambda sid, cwd: None, transcript_activity=lambda sid, cwd: datetime(2026, 1, 1, 12),
        handover_times=lambda ids: {"s1": "2026-01-01T10:20:00+00:00"},
    )
    assert snapshot.get()[0]["status"] == "handed-over"


def test_a_working_session_is_not_handed_over_and_a_broken_lookup_is_ignored():
    busy = ClaudeSession(**{**_idle(None).__dict__, "status": "busy"})
    snapshot = LiveSnapshot(load_sessions=lambda: [busy], live_context=lambda s, c: None,
                            handover_times=lambda ids: {"s1": "2026-01-01T10:20:00+00:00"})
    assert snapshot.get()[0]["status"] == "working"  # a resumed turn shows its running status

    def broken(ids):
        raise RuntimeError("db gone")

    snapshot = LiveSnapshot(load_sessions=lambda: [_idle(None)], live_context=lambda s, c: None, handover_times=broken)
    assert snapshot.get()[0]["status"] == "your-turn"


def test_last_change_is_the_later_of_registry_and_transcript():
    snapshot = LiveSnapshot(
        load_sessions=lambda: [_idle(datetime(2026, 1, 1, 10, tzinfo=timezone.utc))],
        live_context=lambda sid, cwd: None, transcript_activity=lambda sid, cwd: datetime(2026, 1, 1, 10, 30),
    )
    assert snapshot.last_change("s1") == datetime(2026, 1, 1, 10, 30, tzinfo=timezone.utc)
    assert snapshot.last_change("nope") is None


def test_only_an_open_handover_makes_a_live_session_handed_over(isolated_db):
    from app.repositories import session_log_store as store
    from app.domain import live_snapshot

    store.add_handover("mock-open", "2026-12-15T03:12:00+00:00", "h.md", "t")
    handover = store.add_handover("mock-done", "2026-12-15T03:12:00+00:00", "h.md", "t")
    follow_up = store.create_handover_follow_up(
        store.NewFollowUp("handover", "x"), handover["id"],
        store.NewEvent("handover_written", "ledger", "mock-done"), "2026-12-15T03:12:00+00:00",
    )
    store.add_event(
        follow_up["id"], store.new_action_id(), store.NewEvent("done", "you"), "2026-12-15T04:00:00+00:00",
        lambda row, events: "done",
    )

    assert set(live_snapshot._stored_handover_times(["mock-open", "mock-done"])) == {"mock-open"}
