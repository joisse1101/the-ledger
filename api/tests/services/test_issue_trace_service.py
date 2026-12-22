"""The handover issue: create or join, retry, link by hand, resolve and reopen, and the trace.
No test starts `claude`; sessions are mock transcripts under a throwaway Claude folder."""

import json
from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.domain.live_snapshot import LiveSnapshot
from app.repositories import session_log_store as store
from app.repositories.db import paths, snapshot
from app.services import issue_trace_service, session_log_service
from app.services.errors import Conflict, NotFound
from test_api_data import _add_session

CWD = "/h/alpha"
START = "2026-12-15T01:00:00Z"


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch):
    write_config(isolated_db / "claude.json", {})
    monkeypatch.setattr(deps, "live", LiveSnapshot(
        load_sessions=lambda: [], live_context=lambda i, c: None, transcript_activity=lambda i, c: None, ttl=0,
    ))

    def add(session_id, text="build the parser", ts=START):
        _add_session(isolated_db, write_transcript, session_id, CWD, text=text, ts=ts)
        snapshot.refresh()

    return add


def _handover(session_id, pointer="handover-x.md", message_count=1):
    return session_log_service.save_handover(session_id, "## Goal\nx", pointer, message_count=message_count)


def test_a_handover_creates_the_resume_issue_with_one_event_and_no_claude_call(world):
    world("mock-a")

    handover = _handover("mock-a")
    result = issue_trace_service.create_for_handover("mock-a", handover)

    issue = session_log_service.get_issue(result["id"])
    assert result["status"] == "handed-over" and issue["title"].startswith("Resume: ")
    assert issue["repo"] == "alpha" and issue["handover"] is True
    assert [e["label_kind"] for e in issue["trace"]["events"]] == ["handover_written"]
    assert [i["type"] for i in issue["evidence"]] == ["handover"] and issue["evidence_count"] == 1
    assert issue["found_in"] == "mock-a" and issue["sessions"] == []  # not a flag, not in issue_sessions
    assert store.open_flag_counts(["mock-a"]) == {}


def test_a_second_handover_joins_the_unresolved_issue(world):
    world("mock-a")
    first = issue_trace_service.create_for_handover("mock-a", _handover("mock-a"))
    second = issue_trace_service.create_for_handover("mock-a", _handover("mock-a", "handover-x-2.md"))

    issue = session_log_service.get_issue(first["id"])
    assert second["id"] == first["id"] and len(store.list_issues()) == 1
    assert [e["label_kind"] for e in issue["trace"]["events"]] == ["handover_written", "handed_over_again"]
    assert issue["evidence_count"] == 2 and issue["status"] == "handed-over"


def test_after_a_resolve_a_new_handover_makes_a_new_issue(world):
    world("mock-a")
    first = issue_trace_service.create_for_handover("mock-a", _handover("mock-a"))
    session_log_service.update_issue(first["id"], status="closed")

    second = issue_trace_service.create_for_handover("mock-a", _handover("mock-a", "handover-x-2.md"))

    assert second["id"] != first["id"]


def test_the_carrier_that_writes_its_own_handover_joins_the_same_issue(world):
    world("mock-a"), world("mock-b")
    first = issue_trace_service.create_for_handover("mock-a", _handover("mock-a"))
    issue_trace_service.link_by_hand(first["id"], "mock-b")

    again = issue_trace_service.create_for_handover("mock-b", _handover("mock-b", "handover-b.md"))

    issue = session_log_service.get_issue(first["id"])
    assert again["id"] == first["id"] and issue["status"] == "handed-over"
    assert issue["trace"]["current_session"]["session_id"] == "mock-b"


def test_a_failed_issue_keeps_the_handover_and_retry_makes_it_once(world, monkeypatch):
    world("mock-a")
    handover = _handover("mock-a")
    real = store.create_handover_issue
    monkeypatch.setattr(store, "create_handover_issue", lambda *a, **k: (_ for _ in ()).throw(__import__("sqlite3").OperationalError("locked")))

    failed = issue_trace_service.create_for_handover("mock-a", handover)

    assert failed == {"error": "The issue could not be created."}
    assert store.latest_handover("mock-a")["issue_id"] is None
    with pytest.raises(Conflict):
        issue_trace_service.retry_issue("mock-a")
    monkeypatch.setattr(store, "create_handover_issue", real)
    made = issue_trace_service.retry_issue("mock-a")
    again = issue_trace_service.retry_issue("mock-a")
    assert made["id"] == again["id"] and len(store.list_issues()) == 1


def test_retry_without_a_handover_is_not_found(world):
    world("mock-a")
    with pytest.raises(NotFound):
        issue_trace_service.retry_issue("mock-a")


def test_link_by_hand_makes_it_resumed_and_remove_link_goes_back(world):
    world("mock-a"), world("mock-b")
    issue_id = issue_trace_service.create_for_handover("mock-a", _handover("mock-a"))["id"]

    linked = issue_trace_service.link_by_hand(issue_id, "mock-b")

    assert linked["status"] == "resumed" and linked["trace"]["now_in"] is True
    event = linked["trace"]["events"][-1]
    assert event["how"] == "hand" and event["removable"] is True
    with pytest.raises(Conflict, match="Already linked"):
        issue_trace_service.link_by_hand(issue_id, "mock-b")
    back = issue_trace_service.remove_link(issue_id, event["id"])
    assert back["status"] == "handed-over" and [e["kind"] for e in back["trace"]["events"]] == ["handover_written"]


def test_link_to_a_session_that_is_gone_says_not_found(world):
    world("mock-a")
    issue_id = issue_trace_service.create_for_handover("mock-a", _handover("mock-a"))["id"]
    with pytest.raises(NotFound, match="Session not found"):
        issue_trace_service.link_by_hand(issue_id, "mock-gone")
    assert session_log_service.get_issue(issue_id)["status"] == "handed-over"


def test_only_a_hand_link_can_be_removed(world):
    world("mock-a")
    issue_id = issue_trace_service.create_for_handover("mock-a", _handover("mock-a"))["id"]
    handover_event = session_log_service.get_issue(issue_id)["trace"]["events"][0]["id"]
    with pytest.raises(Conflict):
        issue_trace_service.remove_link(issue_id, handover_event)
    with pytest.raises(NotFound):
        issue_trace_service.remove_link(issue_id, 999)


def test_resolving_and_reopening_restore_the_earlier_status_and_free_the_session(world):
    world("mock-a")
    issue_id = issue_trace_service.create_for_handover("mock-a", _handover("mock-a"))["id"]
    assert store.latest_handover("mock-a")["open"] is True

    resolved = session_log_service.update_issue(issue_id, status="closed")
    assert resolved["status"] == "closed" and store.latest_handover("mock-a")["open"] is False
    with pytest.raises(Conflict, match="resolved"):
        issue_trace_service.link_by_hand(issue_id, "mock-a")
    reopened = session_log_service.reopen_issue(issue_id)

    assert reopened["status"] == "handed-over" and store.latest_handover("mock-a")["open"] is True
    with pytest.raises(Conflict):
        session_log_service.reopen_issue(issue_id)


def test_a_deleted_session_leaves_the_trace_and_evidence_readable(world):
    world("mock-a")
    issue_id = issue_trace_service.create_for_handover("mock-a", _handover("mock-a"))["id"]
    store.purge_session("mock-a")
    import shutil
    shutil.rmtree(paths.projects_dir() / paths.sanitize_project_path(CWD), ignore_errors=True)
    snapshot.refresh()

    issue = session_log_service.get_issue(issue_id)

    assert issue["trace"]["events"][0]["session_deleted"] is True
    assert issue["evidence"][0]["session_deleted"] is True and issue["evidence"][0]["file"] == "handover-x.md"


def test_the_tool_trace_has_no_handover_text_and_its_markdown_matches_the_facts(world):
    world("mock-a"), world("mock-b")
    issue_id = issue_trace_service.create_for_handover("mock-a", _handover("mock-a"))["id"]
    issue_trace_service.link_by_hand(issue_id, "mock-b")

    body = issue_trace_service.trace(issue_id)

    assert body["issue"]["status"] == "resumed" and body["current_session"]["session_id"] == "mock-b"
    assert [e["kind"] for e in body["events"]] == ["handover_written", "linked"]
    assert "## Goal" not in json.dumps(body)
    assert "current session: mock-b" in body["markdown"] and "Linked by hand, session mock-b" in body["markdown"]


def test_an_ordinary_issue_traces_only_its_resolve_and_reopen(world):
    world("mock-a")
    issue = session_log_service.create_issue("issue", "A bug", session_id="mock-a")
    session_log_service.update_issue(issue["id"], status="closed")

    body = issue_trace_service.trace(issue["id"])

    assert body["current_session"] is None and [e["kind"] for e in body["events"]] == ["resolved"]
    assert body["issue"]["status"] == "closed"
