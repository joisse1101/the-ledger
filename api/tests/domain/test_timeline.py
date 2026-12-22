"""Timeline rules: window, status filter, card shape."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.domain import timeline

NOW = datetime(2024, 3, 15, 12, 0, tzinfo=timezone.utc)


def test_range_windows():
    day = timeline.build_window("day", [], NOW)
    assert timeline.in_window(NOW - timedelta(hours=23), day)
    assert not timeline.in_window(NOW - timedelta(hours=25), day)
    assert timeline.in_window(NOW - timedelta(days=6), timeline.build_window(None, [], NOW))  # default week
    assert not timeline.in_window(NOW - timedelta(days=8), timeline.build_window(None, [], NOW))
    assert timeline.in_window(NOW - timedelta(days=29), timeline.build_window("month", [], NOW))


def test_naive_and_missing_times():
    window = timeline.build_window("day", [], NOW)
    assert timeline.in_window(datetime(2024, 3, 15, 1, 0), window)
    assert not timeline.in_window(None, window)


def test_months_replace_range_and_handle_december():
    window = timeline.build_window("day", ["2023-12", "2024-01"], NOW)
    assert timeline.in_window(datetime(2023, 12, 31, 23, 59, tzinfo=timezone.utc), window)
    assert timeline.in_window(datetime(2024, 1, 15, tzinfo=timezone.utc), window)
    assert not timeline.in_window(datetime(2024, 2, 1, tzinfo=timezone.utc), window)
    assert not timeline.in_window(NOW, window)


@pytest.mark.parametrize("bad", ["2024-13", "2024-1", "24-01", "abcd-ef", "2024/01", "1960-01"])
def test_bad_month(bad):
    with pytest.raises(ValueError):
        timeline.build_window(None, [bad], NOW)


def test_bad_range_and_status():
    with pytest.raises(ValueError):
        timeline.build_window("year", [], NOW)
    with pytest.raises(ValueError):
        timeline.check_status_filter("done")


@pytest.mark.parametrize(
    "status,flt,expected",
    [
        ("working", "ongoing", True), ("needs-you", "ongoing", True), ("your-turn", "ongoing", True),
        ("working-in-background", "ongoing", True), ("ended", "ongoing", False), ("handed-over", "ongoing", False),
        ("ended", "ended", True), ("working", "ended", False),
        (None, "all", True), (None, "ongoing", False), (None, "ended", False), (None, "handed-over", False),
        ("handed-over", "handed-over", True), ("ended", "handed-over", False),
        ("ended", "all", True),
    ],
)
def test_matches_status(status, flt, expected):
    assert timeline.matches_status(status, flt) is expected


def test_counts_include_every_status_and_leave_out_no_status():
    counts = timeline.count_by_status(["working", "ended", "ended", None])
    assert counts["ended"] == 2 and counts["working"] == 1 and counts["needs-you"] == 0
    assert "unknown" not in counts and sum(counts.values()) == 3


def test_status_filters_are_all_ongoing_ended_handed_over():
    assert timeline.STATUS_FILTERS == ("all", "ongoing", "ended", "handed-over")


def test_completed_is_the_old_name_of_ended():
    assert timeline.check_status_filter("completed") == "ended"
    assert timeline.check_status_filter("ended") == "ended"
    assert timeline.matches_status("ended", timeline.check_status_filter("completed"))


def test_counts_per_option_ignore_the_filter_and_count_a_no_status_session_under_all_only():
    counts = timeline.count_by_filter(["working", "your-turn", "handed-over", "ended", None])
    assert counts == {"all": 5, "ongoing": 2, "ended": 1, "handed-over": 1}


def _transcript(**over):
    base = dict(
        session_id="mock-s1", title="T", project="alpha", git_branch="main", worktree="",
        folder="/w/alpha", folder_exists=True,
        started_at=NOW - timedelta(hours=2), updated_at=NOW, first_prompt="x" * 500,
    )
    base.update(over)
    return SimpleNamespace(**base)


def _live(status="working"):
    return {"status": status, "status_label": status.title(), "quiet_minutes": 33}


def test_card_for_live_session_and_long_prompt():
    card = timeline.build_card(_transcript(), _live(), None, None, 0, 0)
    assert card["status"] == "working" and card["quiet_minutes"] == 33
    assert len(card["why"]) == 400
    assert card["latest_checkpoint"] is None and card["handover"] is None


def test_card_not_live_is_handed_over_with_a_handover_and_ended_without():
    handover = {"created_at": "t", "pointer": "/m/a.md"}
    card = timeline.build_card(_transcript(), None, handover, None, 0, 0)
    assert (card["status"], card["status_label"], card["quiet_minutes"]) == ("handed-over", "Handed over", None)
    assert card["handover"] == {"created_at": "t", "pointer": "/m/a.md"}
    bare = timeline.build_card(_transcript(), None, None, None, 0, 0)
    assert (bare["status"], bare["status_label"]) == ("ended", "Ended")


def test_card_of_a_live_session_with_no_status_has_none():
    live = {"status": None, "status_label": "sleeping", "quiet_minutes": None}
    card = timeline.build_card(_transcript(), live, {"created_at": "t", "pointer": ""}, None, 0, 0)
    assert card["status"] is None and card["status_label"] == "sleeping"


def test_card_resumed_turn_shows_its_running_status_then_handed_over_again():
    handover = {"created_at": "t", "pointer": ""}
    assert timeline.build_card(_transcript(), _live("working"), handover, None, 0, 0)["status"] == "working"
    assert timeline.build_card(_transcript(), _live("handed-over"), handover, None, 0, 0)["status"] == "handed-over"


def test_card_idle_with_handover_is_handed_over_but_working_is_not():
    handover = {"created_at": "t", "pointer": ""}
    assert timeline.build_card(_transcript(), _live("your-turn"), handover, None, 0, 0)["status"] == "handed-over"
    assert timeline.build_card(_transcript(), _live("working"), handover, None, 0, 0)["status"] == "working"
    assert timeline.build_card(_transcript(), _live("your-turn"), None, None, 0, 0)["status"] == "your-turn"


def test_card_checkpoint_shape():
    row = {"id": 4, "created_at": "t", "summary": "s", "state": "ok", "source": "ledger", "error": "private"}
    card = timeline.build_card(_transcript(), _live(), None, row, 3, 2)
    assert card["latest_checkpoint"] == {"id": 4, "created_at": "t", "summary": "s", "state": "ok", "source": "ledger"}
    assert card["checkpoint_count"] == 3 and card["flag_count"] == 2


def test_a_failed_checkpoint_carries_its_reason_on_the_card():
    row = {"id": 5, "created_at": "t", "summary": "", "state": "failed", "source": "ledger", "error": "Sign in, then Retry."}
    card = timeline.build_card(_transcript(), _live(), None, row, 1, 0)
    assert card["latest_checkpoint"]["error"] == "Sign in, then Retry."


TURN = "A turn is running. Wait until it ends."


@pytest.mark.parametrize(
    "live, handover, reason, again",
    [
        (_live("working"), None, TURN, False),
        (_live("waiting") | {"status": "needs-you"}, None, "Answer the question first.", False),
        (_live("your-turn"), None, "", False),
        (None, None, "", False),  # Ended
        (None, {"created_at": "t", "pointer": ""}, "", True),  # Handed over
    ],
)
def test_the_card_claude_field_follows_the_status(live, handover, reason, again):
    claude = timeline.build_card(_transcript(), live, handover, None, 0, 0)["claude"]
    assert claude["summarise"] == {"enabled": not reason, "reason": reason}
    assert claude["write_handover"] == {"enabled": not reason, "reason": reason, "again": again}
    assert claude["run"] is None and "run" in claude


def test_summarise_is_off_when_nothing_changed_since_the_last_good_summary():
    when = (NOW + timedelta(minutes=5)).isoformat()
    claude = timeline.build_card(_transcript(), None, None, None, 0, 0, ok_checkpoint_at=when)["claude"]
    stamp = (NOW + timedelta(minutes=5)).astimezone()
    assert claude["summarise"] == {
        "enabled": False, "reason": f"Nothing new was said since the last summary at {stamp:%H:%M}, so there is nothing to summarise.",
    }
    assert claude["write_handover"]["enabled"] is True  # only Summarise has the nothing-new rule
    earlier = (NOW - timedelta(minutes=5)).isoformat()
    assert timeline.build_card(_transcript(), None, None, None, 0, 0, ok_checkpoint_at=earlier)["claude"][
        "summarise"
    ]["enabled"] is True


def test_a_handover_whose_issue_is_resolved_no_longer_holds_the_session_handed_over():
    from app.domain import timeline as t

    open_handover = {"created_at": "2026-12-15T03:12:00+00:00", "open": True}
    resolved = {"created_at": "2026-12-15T03:12:00+00:00", "open": False}
    idle = {"status": "your-turn", "status_label": "Your turn", "quiet_minutes": None}

    assert t.session_status(None, open_handover)[0] == "handed-over"
    assert t.session_status(None, resolved)[0] == "ended"
    assert t.session_status(idle, open_handover)[0] == "handed-over"
    assert t.session_status(idle, resolved)[0] == "your-turn"
    assert t.session_status(None, {"created_at": "2026-12-15T03:12:00+00:00"})[0] == "handed-over"  # no issue field: open
