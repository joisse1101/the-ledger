"""The replay of a follow-up's events, its steps and the text for tools."""

import pytest

from app.domain import follow_up_trace as trace
from app.repositories.db import follow_up_upgrade

AT = "2026-12-15T03:12:00+00:00"


def _event(kind, session_id="mock-a", undone_at=None, **over):
    return {
        "id": over.pop("id", 1), "action_id": "act", "kind": kind, "how": "you", "session_id": session_id,
        "session_title": "title then", "pointer": "", "created_at": AT, "undone_at": undone_at, **over,
    }


def _events(*kinds):
    return [_event(kind, id=number) for number, kind in enumerate(kinds, 1)]


@pytest.mark.parametrize(
    "kind, events, status",
    [
        ("handover", ["handover_written"], "waiting"),
        ("handover", ["handover_written", "picked_up"], "done"),
        ("handover", ["handover_written", "linked"], "done"),
        ("handover", ["handover_written", "linked", "handover_written"], "waiting"),
        ("handover", ["handover_written", "picked_up", "reopened"], "waiting"),
        ("fix-later", ["flagged"], "waiting"),
        ("fix-later", ["flagged", "picked_up"], "picked-up"),
        ("fix-later", ["flagged", "linked"], "picked-up"),
        ("fix-later", ["flagged", "linked", "done"], "done"),
        ("fix-later", ["flagged", "done", "reopened"], "waiting"),
        ("bookmark", ["flagged", "picked_up"], "waiting"),
        ("bookmark", ["flagged", "linked"], "waiting"),
        ("bookmark", ["flagged", "linked", "done"], "done"),
        ("bookmark", ["flagged", "done", "reopened"], "waiting"),
        ("bookmark", ["flagged", "dismissed"], "waiting"),
    ],
)
def test_the_status_is_the_replay_of_the_events_and_the_upgrade_replays_the_same(kind, events, status):
    listed = _events(*events)

    assert trace.status_after(kind, listed) == status
    assert follow_up_upgrade._replayed(kind, listed) == status


def test_an_undone_event_counts_for_nothing():
    events = [*_events("handover_written"), _event("picked_up", id=2, undone_at=AT)]

    assert trace.status_after("handover", events) == "waiting"
    assert trace.continuing_event(events) is None
    assert [s["kind"] for s in trace.steps(events, {})] == ["handover_written"]


def test_the_continuing_session_is_the_last_pickup_or_link_since_the_last_restart():
    events = [_event("flagged"), _event("linked", "mock-b"), _event("picked_up", "mock-c")]

    assert trace.continuing_event(events)["session_id"] == "mock-c"
    assert trace.continuing_event([*events, _event("reopened", None)]) is None


def test_a_bookmark_keeps_its_link_while_it_stays_waiting():
    events = [_event("flagged"), _event("linked", "mock-b")]

    assert trace.status_after("bookmark", events) == "waiting"
    assert trace.continuing_event(events)["session_id"] == "mock-b"


def test_a_step_of_a_deleted_session_keeps_the_title_it_had():
    facts = {"mock-a": {"title": "title now", "status": "ended", "status_label": "Ended"}}
    events = [_event("flagged"), _event("linked", "mock-gone", id=2)]

    first, second = trace.steps(events, facts)

    assert (first["session_title"], first["session_deleted"]) == ("title now", False)
    assert (second["session_title"], second["session_deleted"]) == ("title then", True)


def test_a_step_before_a_reopen_cannot_be_undone():
    events = _events("flagged", "done", "reopened", "linked")

    assert [s["undoable"] for s in trace.steps(events, {})] == [False, False, True, True]


def test_only_the_newest_reopen_can_be_undone():
    events = _events("flagged", "done", "reopened", "done", "reopened")

    assert [s["undoable"] for s in trace.steps(events, {})] == [False, False, False, False, True]


def test_the_tool_text_names_the_follow_up_its_current_session_and_the_steps_in_utc():
    events = [_event("handover_written"), _event("picked_up", "mock-b", id=2, created_at="2026-12-15T05:00:00+02:00")]
    follow_up = {"id": 7, "title": "Parser", "kind": "handover", "status": "done", "issues": []}
    current = trace.session_of(trace.continuing_event(events), {})

    text = trace.trace_text(follow_up, current, trace.steps(events, {}))

    assert text.splitlines() == [
        "follow-up: Parser (FU-7)", "kind: Handover", "status: Done", "current session: mock-b", "steps:",
        "- Handover written, session mock-a, 2026-12-15T03:12:00Z",
        "- Picked up, session mock-b, 2026-12-15T03:00:00Z",
    ]


def test_the_tool_text_has_one_line_per_linked_issue_and_no_title():
    issues = [
        {"label": "alice/mock-app #12", "url": "https://github.com/alice/mock-app/issues/12", "status": "open",
         "title": "mock issue title"},
        {"label": "gitlab.example.com/bob/mock-api #7",
         "url": "https://gitlab.example.com/bob/mock-api/-/issues/7", "status": "not-checked", "title": ""},
    ]
    follow_up = {"id": 7, "title": "Parser", "kind": "fix-later", "status": "waiting", "issues": issues}

    text = trace.trace_text(follow_up, None, [])

    assert text.splitlines() == [
        "follow-up: Parser (FU-7)", "kind: Fix later", "status: Waiting",
        "linked issue: alice/mock-app #12, https://github.com/alice/mock-app/issues/12, Open",
        "linked issue: gitlab.example.com/bob/mock-api #7, https://gitlab.example.com/bob/mock-api/-/issues/7,"
        " Not checked",
        "steps:",
    ]


def test_a_title_is_the_first_line_of_the_first_text_that_has_one():
    assert trace.title_from("  ", "\n first line \nsecond") == "first line"
    assert trace.title_from("x" * 200) == "x" * 80
    assert trace.title_from("", "  ") == ""
