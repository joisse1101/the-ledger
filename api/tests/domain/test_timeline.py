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
        ("unknown", "ongoing", True), ("ended", "ongoing", False), ("handed-over", "ongoing", False),
        ("ended", "completed", True), ("working", "completed", False),
        ("handed-over", "handed-over", True), ("ended", "handed-over", False),
        ("ended", "all", True),
    ],
)
def test_matches_status(status, flt, expected):
    assert timeline.matches_status(status, flt) is expected


def test_counts_include_every_status():
    counts = timeline.count_by_status(["working", "ended", "ended"])
    assert counts["ended"] == 2 and counts["working"] == 1 and counts["needs-you"] == 0


def _transcript(**over):
    base = dict(
        session_id="mock-s1", title="T", project="alpha", git_branch="main", worktree="",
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


def test_card_not_live_is_ended_even_with_handover():
    handover = {"created_at": "t", "pointer": "/m/a.md"}
    card = timeline.build_card(_transcript(), None, handover, None, 0, 0)
    assert card["status"] == "ended" and card["quiet_minutes"] is None
    assert card["handover"] == {"created_at": "t", "pointer": "/m/a.md"}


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
