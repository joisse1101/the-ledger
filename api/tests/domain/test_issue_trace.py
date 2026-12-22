"""The status events give an issue, the trace they build and its text: pure rules, no store."""

from app.domain import issue_trace


def _event(event_id, kind, session_id="mock-a", how="ledger", title="Flaky widget", pointer="", at="2026-12-15T03:12:00+00:00"):
    return {
        "id": event_id, "kind": kind, "how": how, "session_id": session_id if kind not in ("resolved", "reopened") else None,
        "session_title": title, "pointer": pointer, "created_at": at,
    }


HANDOVER = _event(1, "handover_written", pointer="handover-flaky.md")
RESUMED = _event(2, "resumed", session_id="mock-b", how="prompt", at="2026-12-15T08:20:00+00:00")
AGAIN = _event(3, "handover_written", session_id="mock-b", pointer="handover-flaky-2.md", at="2026-12-15T10:45:00+00:00")
RESOLVED = _event(4, "resolved", how="you", at="2026-12-15T11:02:00+00:00")
REOPENED = _event(5, "reopened", how="you")
LINKED = _event(6, "linked", session_id="mock-c", how="hand")


def test_status_follows_the_events():
    assert issue_trace.status_after([HANDOVER], "open") == "handed-over"
    assert issue_trace.status_after([HANDOVER, RESUMED], "open") == "resumed"
    assert issue_trace.status_after([HANDOVER, RESUMED, AGAIN], "open") == "handed-over"
    assert issue_trace.status_after([HANDOVER, RESUMED, AGAIN, RESOLVED], "open") == "closed"


def test_reopen_restores_the_status_before_the_resolve():
    assert issue_trace.status_after([HANDOVER, RESUMED, RESOLVED, REOPENED], "open") == "resumed"
    assert issue_trace.status_after([HANDOVER, RESOLVED, REOPENED], "open") == "handed-over"


def test_an_ordinary_issue_resolves_and_reopens_from_its_base_status():
    assert issue_trace.status_after([RESOLVED], "written") == "closed"
    assert issue_trace.status_after([RESOLVED, REOPENED], "written") == "written"
    assert issue_trace.status_after([RESOLVED, REOPENED], "open") == "open"
    assert issue_trace.base_status("https://example.com/i/1") == "written"
    assert issue_trace.base_status("") == "open"


def test_a_hand_link_makes_it_resumed_and_removing_it_goes_back():
    assert issue_trace.status_after([HANDOVER, LINKED], "open") == "resumed"
    assert issue_trace.status_after([HANDOVER], "open") == "handed-over"


def _facts(**overrides):
    base = {
        "mock-a": {"title": "Flaky widget", "status": "handed-over", "status_label": "Handed over", "exists": True},
        "mock-b": {"title": "Flaky widget, day two", "status": "working", "status_label": "Working", "exists": True},
    }
    base.update(overrides)
    return base


def test_the_trace_names_the_carrier_and_labels_a_second_handover():
    trace = issue_trace.build_trace("handed-over", [HANDOVER, RESUMED, AGAIN], _facts())

    assert [e["label_kind"] for e in trace["events"]] == ["handover_written", "resumed", "handed_over_again"]
    assert trace["current_session"]["session_id"] == "mock-b" and trace["now_in"] is False
    assert trace["events"][0]["removable"] is False


def test_a_resumed_issue_shows_now_in_and_the_hint_once_the_carrier_ended():
    live = issue_trace.build_trace("resumed", [HANDOVER, RESUMED], _facts())
    ended = issue_trace.build_trace(
        "resumed", [HANDOVER, RESUMED],
        _facts(**{"mock-b": {"title": "day two", "status": "ended", "status_label": "Ended", "exists": True}}),
    )

    assert live["now_in"] is True and live["hint"] is None
    assert ended["hint"] == "carrier_ended"


def test_a_deleted_session_keeps_the_event_text_and_is_marked():
    trace = issue_trace.build_trace("handed-over", [HANDOVER], {})

    event = trace["events"][0]
    assert event["session_deleted"] is True and event["session_title"] == "Flaky widget"
    assert event["pointer"] == "handover-flaky.md" and trace["current_session"]["deleted"] is True


def test_only_a_hand_link_is_removable():
    trace = issue_trace.build_trace("resumed", [HANDOVER, LINKED], _facts(**{"mock-c": {"title": "c", "status": "working", "status_label": "Working", "exists": True}}))

    assert [e["removable"] for e in trace["events"]] == [False, True]


def test_the_text_for_tools_holds_the_issue_status_session_and_events_in_utc():
    issue = {"id": 153, "title": "Resume: Flaky widget", "status": "resumed"}
    trace = issue_trace.build_trace("resumed", [HANDOVER, RESUMED], _facts())

    assert issue_trace.trace_text(issue, trace).splitlines() == [
        "issue: Resume: Flaky widget (#153)",
        "status: Resumed",
        "current session: mock-b",
        "events:",
        "- Handover written, session mock-a, 2026-12-15T03:12:00Z",
        "- Resumed in session mock-b, 2026-12-15T08:20:00Z",
    ]
