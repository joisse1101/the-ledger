"""Pure rules of the Timeline: the time window, the status filter and the card shape."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Optional, Sequence

from app.domain.session_status import SessionStatus, handover_is_current

RANGES = {"day": timedelta(days=1), "week": timedelta(days=7), "month": timedelta(days=30)}
DEFAULT_RANGE = "week"
STATUS_FILTERS = ("all", "ongoing", "completed", "handed-over")
_FIRST_PROMPT_LIMIT = 400

Window = list[tuple[datetime, datetime]]


def _aware(value: Optional[datetime]) -> Optional[datetime]:
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def month_window(month: str) -> tuple[datetime, datetime]:
    """The UTC span of a `YYYY-MM` month. Raises ValueError for anything else."""
    if len(month) != 7 or month[4] != "-":
        raise ValueError(f"month must look like YYYY-MM, not {month!r}")
    year, number = int(month[:4]), int(month[5:])
    if not 1 <= number <= 12 or year < 1970:
        raise ValueError(f"month must look like YYYY-MM, not {month!r}")
    start = datetime(year, number, 1, tzinfo=timezone.utc)
    end = datetime(year + (number == 12), number % 12 + 1, 1, tzinfo=timezone.utc)
    return start, end


def build_window(range_name: Optional[str], months: Sequence[str], now: datetime) -> Window:
    """The spans a session's last update may fall in. Chosen months replace the range."""
    if months:
        return [month_window(month) for month in months]
    name = range_name or DEFAULT_RANGE
    if name not in RANGES:
        raise ValueError(f"range must be one of {', '.join(RANGES)}")
    return [(now - RANGES[name], now + timedelta(seconds=1))]


def in_window(updated_at: Optional[datetime], window: Window) -> bool:
    stamp = _aware(updated_at)
    return stamp is not None and any(start <= stamp < end for start, end in window)


def check_status_filter(value: str) -> str:
    if value not in STATUS_FILTERS:
        raise ValueError(f"status must be one of {', '.join(STATUS_FILTERS)}")
    return value


def matches_status(status: str, status_filter: str) -> bool:
    """`ongoing` is every status but ended and handed-over; `completed` is ended."""
    if status_filter == "all":
        return True
    if status_filter == "completed":
        return status == SessionStatus.ENDED.value
    if status_filter == "handed-over":
        return status == SessionStatus.HANDED_OVER.value
    return status not in (SessionStatus.ENDED.value, SessionStatus.HANDED_OVER.value)


def count_by_status(statuses: Sequence[str]) -> dict[str, int]:
    """One entry per status in the set (zero included), so a strip never has a hole."""
    counts = {status.value: 0 for status in SessionStatus}
    for status in statuses:
        counts[status] = counts.get(status, 0) + 1
    return counts


def _checkpoint(row: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
    if row is None:
        return None
    card = {
        "id": row["id"], "created_at": row["created_at"], "summary": row["summary"],
        "state": row["state"], "source": row["source"],
    }
    # A failed run's reason is a short, safe sentence the notice shows; an ok row's error stays private.
    if row["state"] == "failed":
        card["error"] = row["error"]
    return card


def session_status(
    live_item: Optional[dict[str, Any]], handover: Optional[dict[str, Any]]
) -> tuple[str, str, Optional[int]]:
    """A session's status, label and Quiet minutes: `ended` when not live, `handed-over` when idle with a handover."""
    if live_item is None:
        return SessionStatus.ENDED.value, "Ended", None
    status, label, quiet = live_item["status"], live_item["status_label"], live_item.get("quiet_minutes")
    if (
        status == SessionStatus.YOUR_TURN.value and handover is not None
        and handover_is_current(handover.get("created_at"), live_item.get("updated_at"))
    ):
        status, label = SessionStatus.HANDED_OVER.value, "Handed over"
    return status, label, quiet


def _handover_failure(
    status: str, live_item: Optional[dict[str, Any]], failure: Optional[dict[str, Any]]
) -> Optional[dict[str, Any]]:
    """The failed handover attempt a Your turn card shows, while nothing happened in the session since it failed."""
    if failure is None or live_item is None or status != SessionStatus.YOUR_TURN.value:
        return None
    if not handover_is_current(failure["created_at"], live_item.get("updated_at")):
        return None
    return {"created_at": failure["created_at"], "error": failure["error"]}


def build_card(
    transcript: Any,
    live_item: Optional[dict[str, Any]],
    handover: Optional[dict[str, Any]],
    checkpoint: Optional[dict[str, Any]],
    checkpoint_count: int,
    flag_count: int,
    handover_failure: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """One Timeline card. A live idle session with a handover is `handed-over`; one not live is `ended`."""
    status, label, quiet = session_status(live_item, handover)
    return {
        "session_id": transcript.session_id,
        "title": transcript.title,
        "project": transcript.project,
        "git_branch": transcript.git_branch,
        "worktree": transcript.worktree,
        "started_at": transcript.started_at.isoformat() if transcript.started_at else None,
        "updated_at": transcript.updated_at.isoformat() if transcript.updated_at else None,
        "why": transcript.first_prompt[:_FIRST_PROMPT_LIMIT],
        "status": status,
        "status_label": label,
        "quiet_minutes": quiet,
        "latest_checkpoint": _checkpoint(checkpoint),
        "checkpoint_count": checkpoint_count,
        "flag_count": flag_count,
        "handover_failure": _handover_failure(status, live_item, handover_failure),
        "handover": (
            {"created_at": handover["created_at"], "pointer": handover["pointer"]} if handover else None
        ),
    }
