"""How a resume is found: the same session taking new messages, or a new session whose first prompt carries
the handover file name or the issue number. Mock transcripts only; nothing starts `claude`."""

import json
from datetime import datetime, timedelta, timezone

import pytest

from app import deps
from app.core import headless
from app.domain.live_snapshot import LiveSnapshot
from app.repositories import session_log_store as store
from app.repositories.db import paths, scanner, snapshot
from app.services import issue_trace_service, session_log_service
from test_api_data import _add_session

CWD = "/h/alpha"
POINTER = "handover-build-the-parser-mock-a.md"


def _later(minutes):
    return (datetime.now(timezone.utc) + timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch):
    write_config(isolated_db / "claude.json", {})
    monkeypatch.setattr(deps, "live", LiveSnapshot(
        load_sessions=lambda: [], live_context=lambda i, c: None, transcript_activity=lambda i, c: None, ttl=0,
    ))
    _add_session(isolated_db, write_transcript, "mock-a", CWD, text="build the parser", ts="2026-12-15T01:00:00Z")
    snapshot.refresh()
    handover = session_log_service.save_handover("mock-a", "## Goal\nx", POINTER, message_count=1)
    created_id = issue_trace_service.create_for_handover("mock-a", handover)["id"]

    class World:
        root = isolated_db
        issue_id = created_id

        @staticmethod
        def session(session_id, text, ts, cwd=CWD):
            _add_session(isolated_db, write_transcript, session_id, cwd, text=text, ts=ts)
            snapshot.refresh()

        @staticmethod
        def append(session_id, *lines, cwd=CWD):
            path = isolated_db / "projects" / paths.sanitize_project_path(cwd) / f"{session_id}.jsonl"
            with path.open("a", encoding="utf-8") as f:
                for line in lines:
                    f.write(json.dumps(line) + "\n")
            snapshot.refresh()

        @staticmethod
        def issue():
            return session_log_service.get_issue(World.issue_id)

    return World


def _events(world):
    return [e["kind"] for e in store.list_events([world.issue_id])[world.issue_id]]


def test_the_same_session_taking_a_new_message_resumes_the_issue(world):
    world.append("mock-a", {"type": "user", "timestamp": _later(1), "sessionId": "mock-a", "message": {"content": "and one more thing"}})

    assert issue_trace_service.reconcile(force=True) == 1

    issue = world.issue()
    event = issue["trace"]["events"][-1]
    assert issue["status"] == "resumed" and (event["kind"], event["how"], event["session_id"]) == ("resumed", "session_id", "mock-a")
    assert issue["trace"]["current_session"]["session_id"] == "mock-a"


def test_metadata_without_a_new_message_does_not_count(world):
    world.append("mock-a", {"type": "summary", "summary": "x", "leafUuid": "u"})

    assert issue_trace_service.reconcile(force=True) == 0
    assert world.issue()["status"] == "handed-over"


def test_a_session_running_a_turn_now_resumes_the_issue(world):
    live = [{"session_id": "mock-a", "status": "working", "cwd": CWD, "title": "t", "first_prompt": "", "started_at": None}]

    assert issue_trace_service.reconcile(live) == 1
    assert world.issue()["status"] == "resumed"


@pytest.mark.parametrize("prompt", [
    f"Resume the work from the handover in my project memory:\n~/.claude/projects/p/memory/{POINTER}\nRead it.",
    "Issue: Resume: build the parser (Ledger issue #{id}). Read the handover, then continue.",
])
def test_a_new_session_started_from_the_prompt_carries_the_issue_and_the_original_stays_handed_over(world, prompt):
    world.session("mock-b", prompt.format(id=world.issue_id), _later(5))

    assert issue_trace_service.reconcile(force=True) == 1

    issue = world.issue()
    event = issue["trace"]["events"][-1]
    assert (event["how"], event["session_id"]) == ("prompt", "mock-b")
    assert issue["trace"]["current_session"]["session_id"] == "mock-b" and issue["status"] == "resumed"
    assert store.latest_handover("mock-a")["open"] is True  # the original stays Handed over
    assert store.handover_issues_of(["mock-b"])["mock-b"]["role"] == "carrier"


def test_a_prompt_naming_another_issue_number_does_not_match(world):
    world.session("mock-b", f"Issue: x (Ledger issue #{world.issue_id}0). go", _later(5))

    assert issue_trace_service.reconcile(force=True) == 0


def test_a_session_that_started_before_the_handover_is_not_the_carrier(world):
    world.session("mock-b", f"Ledger issue #{world.issue_id}", "2020-01-01T00:00:00Z")

    assert issue_trace_service.reconcile(force=True) == 0


def test_the_ledgers_own_headless_run_that_quotes_the_prompt_is_not_a_resume(world):
    world.session("mock-h", f"Ledger issue #{world.issue_id} {POINTER}", _later(5), cwd=str(headless.headless_dir()))
    live = [{"session_id": "mock-h2", "status": "working", "cwd": str(headless.headless_dir()), "title": "h",
             "first_prompt": f"Ledger issue #{world.issue_id}", "started_at": _later(5)}]

    assert issue_trace_service.reconcile(live, force=True) == 0
    assert world.issue()["status"] == "handed-over"


def test_a_live_session_with_the_prompt_is_found_without_a_transcript_scan(world, monkeypatch):
    monkeypatch.setattr(issue_trace_service, "_last_scan", 10**12)  # a scan was just done: live items only
    live = [{"session_id": "mock-b", "status": "working", "cwd": CWD, "title": "day two",
             "first_prompt": f"Ledger issue #{world.issue_id}", "started_at": _later(5)}]

    assert issue_trace_service.reconcile(live) == 1
    assert world.issue()["trace"]["current_session"]["title"] == "day two"


def test_a_resumed_issue_is_recorded_once_and_a_later_handover_arms_it_again(world):
    world.append("mock-a", {"type": "user", "timestamp": _later(1), "sessionId": "mock-a", "message": {"content": "more"}})
    assert issue_trace_service.reconcile(force=True) == 1
    assert issue_trace_service.reconcile(force=True) == 0
    assert _events(world) == ["handover_written", "resumed"]

    handover = session_log_service.save_handover("mock-a", "## Goal\ny", "handover-2.md", message_count=2)
    issue_trace_service.create_for_handover("mock-a", handover)

    assert world.issue()["status"] == "handed-over"
    world.append("mock-a", {"type": "user", "timestamp": _later(2), "sessionId": "mock-a", "message": {"content": "again"}})
    assert issue_trace_service.reconcile(force=True) == 1
    assert _events(world) == ["handover_written", "resumed", "handover_written", "resumed"]


def test_reading_issues_the_trace_and_the_timeline_records_nothing(world):
    world.append("mock-a", {"type": "user", "timestamp": _later(1), "sessionId": "mock-a", "message": {"content": "more"}})

    session_log_service.list_issues()
    session_log_service.get_issue(world.issue_id)
    issue_trace_service.trace(world.issue_id)
    session_log_service.get_timeline()

    assert _events(world) == ["handover_written"]


def test_the_live_snapshot_calls_the_listener_after_each_fresh_computation(isolated_db):
    seen = []
    snap = LiveSnapshot(load_sessions=lambda: [], live_context=lambda i, c: None, transcript_activity=lambda i, c: None, ttl=0)
    snap.add_listener(seen.append)
    snap.add_listener(seen.append)  # the same listener is not added twice

    snap.get()

    assert seen == [[]]


def test_the_resume_prompt_token_survives_the_scanners_normaliser():
    text = "Resume the work from the handover in my project memory:\n~/.claude/projects/p/memory/h.md\n" \
           "Issue: Resume: Flaky (Ledger issue #153). Read the handover, then continue where it stops."

    assert "Ledger issue #153" in scanner._normalize_snippet(text)
