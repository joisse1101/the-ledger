"""Follow-ups made, linked, closed, reopened, undone and read. No test starts `claude`; sessions are mock
transcripts under a throwaway Claude folder."""

import json
import shutil
import sqlite3

import pytest

from app import deps
from app.core.linked_issue import IssueRef
from app.domain.live_snapshot import LiveSnapshot
from app.repositories import linked_issue_store, session_log_store as store
from app.repositories.db import connection, paths, snapshot
from app.services import follow_up_service as service, session_log_service
from app.services.errors import Conflict, InvalidInput, NotFound
from test_api_data import _add_session

CWD = "/h/alpha"
START = "2026-12-15T01:00:00Z"


@pytest.fixture
def world(isolated_db, write_config, write_transcript, monkeypatch):
    write_config(isolated_db / "claude.json", {})
    monkeypatch.setattr(deps, "live", LiveSnapshot(
        load_sessions=lambda: [], live_context=lambda i, c: None, transcript_activity=lambda i, c: None, ttl=0,
    ))

    def add(*session_ids, text="build the parser"):
        for session_id in session_ids:
            _add_session(isolated_db, write_transcript, session_id, CWD, text=text, ts=START)
        snapshot.refresh()

    return add


def _hand_over(session_id, pointer="handover-x.md"):
    handover = session_log_service.save_handover(session_id, "## Goal\nx", pointer, message_count=1)
    return service.create_for_handover(session_id, handover)["id"]


def _kinds(follow_up_id):
    return [step["kind"] for step in service.get_follow_up(follow_up_id)["steps"]]


def test_a_handover_makes_one_waiting_follow_up_with_one_step(world):
    world("mock-a")

    follow_up = service.get_follow_up(_hand_over("mock-a"))

    assert (follow_up["kind"], follow_up["status"], follow_up["title"], follow_up["project"]) == (
        "handover", "waiting", "build the parser", "alpha")
    assert _kinds(follow_up["id"]) == ["handover_written"]
    assert follow_up["flagged_in"]["session_id"] == "mock-a" and follow_up["current_session"] is None
    assert follow_up["handover"]["pointer"] == "handover-x.md" and follow_up["flags"] == []
    assert store.open_flag_counts(["mock-a"]) == {}  # a handover is not a flag
    assert store.latest_handover("mock-a")["open"] is True


# ---- handing over again ----


def test_handing_over_a_still_waiting_session_updates_its_follow_up(world):
    world("mock-a")
    first = _hand_over("mock-a")

    second = _hand_over("mock-a", "handover-x-2.md")

    assert second == first and len(store.list_follow_ups()) == 1
    assert service.get_follow_up(first)["handover"]["pointer"] == "handover-x-2.md"


def test_the_session_that_continued_a_handover_gets_its_own_follow_up(world):
    world("mock-a", "mock-b")
    first = _hand_over("mock-a")
    service.link(first, "mock-b")

    second = _hand_over("mock-b", "handover-b.md")

    assert second != first
    assert service.get_follow_up(first)["status"] == "done"
    assert service.get_follow_up(second)["status"] == "waiting"


def test_a_session_whose_unfinished_link_was_undone_gets_its_own_follow_up(world):
    world("mock-a", "mock-b")
    first = _hand_over("mock-a")
    service.undo(first, service.link(first, "mock-b")["action_id"])

    assert _hand_over("mock-b", "handover-b.md") != first


def test_handing_over_after_done_makes_a_new_follow_up(world):
    world("mock-a")
    first = _hand_over("mock-a")
    service.mark_done(first)

    assert _hand_over("mock-a", "handover-x-2.md") != first


def test_a_failed_follow_up_keeps_the_handover_and_retry_makes_it_once(world, monkeypatch):
    world("mock-a")
    handover = session_log_service.save_handover("mock-a", "## Goal\nx", "handover-x.md", message_count=1)

    def locked(*args, **kwargs):
        raise sqlite3.OperationalError("locked")

    with monkeypatch.context() as patch:
        patch.setattr(store, "create_handover_follow_up", locked)
        assert service.create_for_handover("mock-a", handover) == {"error": "The follow-up could not be created."}
        with pytest.raises(Conflict):
            service.retry_handover_follow_up("mock-a")
    assert store.latest_handover("mock-a")["follow_up_id"] is None

    made = service.retry_handover_follow_up("mock-a")

    assert service.retry_handover_follow_up("mock-a") == made and len(store.list_follow_ups()) == 1
    assert service.get_follow_up(made["id"])["steps"][0]["at"] == handover["created_at"]


def test_retry_without_a_handover_is_not_found(world):
    world("mock-a")
    with pytest.raises(NotFound):
        service.retry_handover_follow_up("mock-a")


# ---- link ----


def test_linking_a_session_makes_a_handover_done_by_hand(world):
    world("mock-a", "mock-b")
    follow_up_id = _hand_over("mock-a")

    answer = service.link(follow_up_id, "mock-b")

    linked = answer["follow_up"]
    assert linked["status"] == "done" and linked["current_session"]["session_id"] == "mock-b"
    last = linked["steps"][-1]
    assert (last["kind"], last["how"], last["action_id"], last["undoable"]) == (
        "linked", "hand", answer["action_id"], True)


def test_linking_an_unknown_session_is_not_found_and_changes_nothing(world):
    world("mock-a")
    follow_up_id = _hand_over("mock-a")

    with pytest.raises(NotFound, match="Session not found"):
        service.link(follow_up_id, "mock-gone")

    assert _kinds(follow_up_id) == ["handover_written"]
    with pytest.raises(NotFound):
        service.link(999, "mock-a")


def test_linking_the_linked_session_again_is_a_conflict(world):
    world("mock-a", "mock-b")
    follow_up_id = service.flag_session("mock-a", "fix-later")["follow_up"]["id"]
    service.link(follow_up_id, "mock-b")

    with pytest.raises(Conflict, match="Already linked"):
        service.link(follow_up_id, "mock-b")

    assert _kinds(follow_up_id) == ["flagged", "linked"]


def test_linking_a_done_follow_up_is_a_conflict(world):
    world("mock-a", "mock-b")
    follow_up_id = _hand_over("mock-a")
    service.mark_done(follow_up_id)

    with pytest.raises(Conflict, match="Reopen"):
        service.link(follow_up_id, "mock-b")


@pytest.mark.parametrize("kind, status", [("fix-later", "picked-up"), ("bookmark", "waiting")])
def test_linking_a_flagged_session_gives_the_status_of_its_kind(world, kind, status):
    world("mock-a", "mock-b")
    follow_up_id = service.flag_session("mock-a", kind)["follow_up"]["id"]

    linked = service.link(follow_up_id, "mock-b")["follow_up"]

    assert linked["status"] == status and linked["current_session"]["session_id"] == "mock-b"


# ---- undo ----


def test_undoing_a_link_on_a_handover_makes_it_waiting_with_no_session(world):
    world("mock-a", "mock-b")
    follow_up_id = _hand_over("mock-a")
    action_id = service.link(follow_up_id, "mock-b")["action_id"]

    undone = service.undo(follow_up_id, action_id)["follow_up"]

    assert undone["status"] == "waiting" and undone["current_session"] is None
    assert _kinds(follow_up_id) == ["handover_written"]
    assert store.latest_handover("mock-a")["open"] is True


def test_undoing_mark_done_on_a_picked_up_follow_up_keeps_its_link(world):
    world("mock-a", "mock-b")
    follow_up_id = service.flag_session("mock-a", "fix-later")["follow_up"]["id"]
    service.link(follow_up_id, "mock-b")
    done = service.mark_done(follow_up_id)["action_id"]

    undone = service.undo(follow_up_id, done)["follow_up"]

    assert undone["status"] == "picked-up" and undone["current_session"]["session_id"] == "mock-b"


def test_undoing_a_link_after_mark_done_takes_back_both(world):
    world("mock-a", "mock-b")
    follow_up_id = service.flag_session("mock-a", "fix-later")["follow_up"]["id"]
    linked = service.link(follow_up_id, "mock-b")["action_id"]
    service.mark_done(follow_up_id)

    undone = service.undo(follow_up_id, linked)["follow_up"]

    assert undone["status"] == "waiting" and undone["current_session"] is None


def test_undoing_an_action_twice_or_before_a_reopen_is_a_conflict(world):
    world("mock-a")
    follow_up_id = service.flag_session("mock-a", "bookmark")["follow_up"]["id"]
    first = service.mark_done(follow_up_id)["action_id"]
    service.undo(follow_up_id, first)
    with pytest.raises(Conflict):
        service.undo(follow_up_id, first)

    second = service.mark_done(follow_up_id)["action_id"]
    service.reopen(follow_up_id)
    with pytest.raises(Conflict):
        service.undo(follow_up_id, second)

    assert service.get_follow_up(follow_up_id)["status"] == "waiting"
    with pytest.raises(NotFound):
        service.undo(999, first)


def test_undoing_a_reopen_makes_it_done_again_with_the_same_session(world):
    world("mock-a", "mock-b")
    follow_up_id = _hand_over("mock-a")
    service.link(follow_up_id, "mock-b")
    reopened = service.reopen(follow_up_id)["action_id"]

    undone = service.undo(follow_up_id, reopened)["follow_up"]

    assert undone["status"] == "done" and undone["current_session"]["session_id"] == "mock-b"
    assert [s["undoable"] for s in undone["steps"]] == [False, True]


@pytest.mark.parametrize("kind, status", [("handover", "done"), ("fix-later", "picked-up")])
def test_a_link_made_after_a_reopen_still_counts_when_the_reopen_is_undone(world, kind, status):
    world("mock-a", "mock-b", "mock-c")
    follow_up_id = _hand_over("mock-a") if kind == "handover" else (
        service.flag_session("mock-a", kind)["follow_up"]["id"])
    service.link(follow_up_id, "mock-b")
    if kind != "handover":
        service.mark_done(follow_up_id)
    reopened = service.reopen(follow_up_id)["action_id"]
    service.link(follow_up_id, "mock-c")

    undone = service.undo(follow_up_id, reopened)["follow_up"]

    assert undone["status"] == status and undone["current_session"]["session_id"] == "mock-c"
    assert [s["session_id"] for s in undone["steps"] if s["kind"] == "linked"] == ["mock-b", "mock-c"]


def test_an_undone_link_is_put_back_with_who_made_it_and_when(world):
    world("mock-a", "mock-b")
    follow_up_id = _hand_over("mock-a")
    linked = service.link(follow_up_id, "mock-b")
    service.undo(follow_up_id, linked["action_id"])

    restored = service.restore(follow_up_id, linked["action_id"])["follow_up"]

    assert restored["status"] == "done" and restored["steps"] == linked["follow_up"]["steps"]
    assert service.undo(follow_up_id, linked["action_id"])["follow_up"]["status"] == "waiting"


def test_putting_a_link_back_after_another_one_was_made_is_a_conflict(world):
    world("mock-a", "mock-b", "mock-c")
    follow_up_id = _hand_over("mock-a")
    first = service.link(follow_up_id, "mock-b")["action_id"]
    service.undo(follow_up_id, first)
    service.link(follow_up_id, "mock-c")

    with pytest.raises(Conflict):
        service.restore(follow_up_id, first)

    assert service.get_follow_up(follow_up_id)["current_session"]["session_id"] == "mock-c"
    with pytest.raises(NotFound):
        service.restore(999, first)


def test_undo_and_reopen_keep_the_message_count_of_the_handover_session(world):
    world("mock-a")
    follow_up_id = _hand_over("mock-a")
    done = service.mark_done(follow_up_id)["action_id"]
    service.undo(follow_up_id, done)
    service.mark_done(follow_up_id)
    service.reopen(follow_up_id)

    events = store.list_events([follow_up_id])[follow_up_id]

    assert [e["message_count"] for e in events if e["undone_at"] or e["kind"] == "reopened"] == [1, 1]


# ---- done and reopen ----


def test_a_done_follow_up_reopens_and_keeps_its_history(world):
    world("mock-a")
    follow_up_id = service.flag_session("mock-a", "bookmark")["follow_up"]["id"]
    assert service.mark_done(follow_up_id)["follow_up"]["status"] == "done"
    with pytest.raises(Conflict):
        service.mark_done(follow_up_id)

    reopened = service.reopen(follow_up_id)["follow_up"]

    assert reopened["status"] == "waiting" and _kinds(follow_up_id) == ["flagged", "done", "reopened"]


def test_reopening_a_follow_up_that_is_not_done_is_a_conflict(world):
    world("mock-a")
    follow_up_id = _hand_over("mock-a")

    with pytest.raises(Conflict):
        service.reopen(follow_up_id)

    assert _kinds(follow_up_id) == ["handover_written"]


# ---- flagging a session and reading ----


def test_flagging_a_session_saves_the_note_and_counts_it(world):
    world("mock-a")

    answer = service.flag_session("mock-a", "fix-later", note=" tidy the loop\nlater ")

    follow_up = answer["follow_up"]
    assert (follow_up["title"], follow_up["note"], follow_up["status"]) == (
        "tidy the loop", "tidy the loop\nlater", "waiting")
    assert answer["action_id"] == follow_up["steps"][0]["action_id"]
    assert store.open_flag_counts(["mock-a"]) == {"mock-a": 1}


def test_flagging_a_session_refuses_a_handover_and_an_unknown_session(world):
    world("mock-a")
    with pytest.raises(InvalidInput):
        service.flag_session("mock-a", "handover")
    with pytest.raises(NotFound):
        service.flag_session("mock-gone", "bookmark")
    assert store.list_follow_ups() == []


def test_the_list_filters_by_status_kind_and_continuing_session(world):
    world("mock-a", "mock-b")
    handover = _hand_over("mock-a")
    bookmark = service.flag_session("mock-a", "bookmark")["follow_up"]["id"]
    service.link(handover, "mock-b")

    assert [f["id"] for f in service.list_follow_ups(session_id="mock-b")] == [handover]
    assert [f["id"] for f in service.list_follow_ups(status="waiting")] == [bookmark]
    assert [f["id"] for f in service.list_follow_ups(kind="handover")] == [handover]
    with pytest.raises(InvalidInput):
        service.list_follow_ups(status="open")
    with pytest.raises(InvalidInput):
        service.list_follow_ups(kind="issue")


def test_a_deleted_session_leaves_the_follow_up_readable(world):
    world("mock-a")
    follow_up_id = _hand_over("mock-a")
    store.purge_session("mock-a")
    shutil.rmtree(paths.projects_dir() / paths.sanitize_project_path(CWD), ignore_errors=True)
    snapshot.refresh()

    follow_up = service.get_follow_up(follow_up_id)

    step = follow_up["steps"][0]
    assert (step["session_deleted"], step["session_title"], step["pointer"]) == (
        True, "build the parser", "handover-x.md")
    assert follow_up["flagged_in"]["deleted"] is True and follow_up["handover"] is None


def _link_two_issues(follow_up_id):
    for repo, number in (("alice/mock-app", 9), ("alice/mock-app", 2)):
        linked_issue_store.add(follow_up_id, IssueRef("github", "github.com", repo, number), "2026-12-15T02:00:00+00:00")


def test_every_view_lists_the_linked_issues_in_the_order_they_were_linked(world):
    world("mock-a")
    with_issues = _hand_over("mock-a")
    without = service.flag_session("mock-a", "bookmark")["follow_up"]["id"]
    _link_two_issues(with_issues)

    listed = {f["id"]: f for f in service.list_follow_ups()}

    assert listed[without]["issues"] == []
    assert [issue["number"] for issue in listed[with_issues]["issues"]] == [9, 2]
    first = service.get_follow_up(with_issues)["issues"][0]
    assert first == {
        "id": first["id"], "provider": "github", "host": "github.com", "repo": "alice/mock-app", "number": 9,
        "url": "https://github.com/alice/mock-app/issues/9", "label": "alice/mock-app #9", "status": "not-checked",
        "title": "", "error": "", "checked_at": None,
    }
    assert "issue_url" not in json.dumps(listed)


def test_mark_done_reopen_undo_and_restore_leave_the_checked_issues_as_they_were(world):
    world("mock-a", "mock-b")
    follow_up_id = _hand_over("mock-a")
    _link_two_issues(follow_up_id)
    first, second = (issue["id"] for issue in service.get_follow_up(follow_up_id)["issues"])
    linked_issue_store.save_results(
        [
            linked_issue_store.CheckResult(first, status="closed", title="mock title"),
            linked_issue_store.CheckResult(second, error="not-found"),
        ],
        "2026-12-16T02:00:00+00:00",
    )
    checked = service.get_follow_up(follow_up_id)["issues"]

    linked = service.link(follow_up_id, "mock-b")
    answers = [
        linked,
        service.undo(follow_up_id, linked["action_id"]),
        service.restore(follow_up_id, linked["action_id"]),
        service.reopen(follow_up_id),
    ]
    done = service.mark_done(follow_up_id)
    answers += [done, service.undo(follow_up_id, done["action_id"])]

    for answer in answers:
        assert answer["follow_up"]["issues"] == checked


def test_the_tool_trace_names_each_linked_issue_without_its_title(world):
    world("mock-a")
    follow_up_id = _hand_over("mock-a")
    _link_two_issues(follow_up_id)
    with connection.connect_history() as conn:
        conn.execute("UPDATE follow_up_issues SET issue_title = 'mock issue title', issue_status = 'not-planned'")

    body = service.trace(follow_up_id)

    assert [issue["number"] for issue in body["follow_up"]["issues"]] == [9, 2]
    assert all("title" not in issue for issue in body["follow_up"]["issues"])
    assert "mock issue title" not in json.dumps(body) and "issue_url" not in json.dumps(body)
    assert "linked issue: alice/mock-app #9, https://github.com/alice/mock-app/issues/9, Closed as not planned" in body["markdown"]
    assert service.get_follow_up(follow_up_id)["issues"][0]["title"] == "mock issue title"


def test_the_tool_trace_has_no_handover_text_and_its_text_matches_the_facts(world):
    world("mock-a", "mock-b")
    follow_up_id = _hand_over("mock-a")
    service.link(follow_up_id, "mock-b")

    body = service.trace(follow_up_id)

    assert body["follow_up"] == {
        "number": follow_up_id, "kind": "handover", "title": "build the parser", "status": "done",
        "project": "alpha", "issues": [],
    }
    assert body["current_session"]["session_id"] == "mock-b"
    assert [(e["kind"], e["handover_file"]) for e in body["events"]] == [
        ("handover_written", "handover-x.md"), ("linked", "")]
    assert "## Goal" not in json.dumps(body)
    assert "current session: mock-b" in body["markdown"] and "Linked by hand, session mock-b" in body["markdown"]
    with pytest.raises(NotFound):
        service.trace(999)
