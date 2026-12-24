"""Pure rules of the Timeline: the time window, the status filter and the card shape."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Optional, Sequence

from app.domain.follow_up_trace import no_links
from app.domain.session_status import ONGOING, SessionStatus, claude_call_block_reason, resolve_status, status_label

RANGES = {"day": timedelta(days=1), "week": timedelta(days=7), "month": timedelta(days=30)}
DEFAULT_RANGE = "week"
STATUS_FILTERS = ("all", "ongoing", "ended", "handed-over")
# The old name of `ended`, still accepted from saved links and callers and normalised at the boundary.
STATUS_FILTER_ALIASES = {"completed": "ended"}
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
    """The filter value as `STATUS_FILTERS` spells it (`completed` becomes `ended`); ValueError for any other."""
    normalised = STATUS_FILTER_ALIASES.get(value, value)
    if normalised not in STATUS_FILTERS:
        raise ValueError(f"status must be one of {', '.join(STATUS_FILTERS)}")
    return normalised


def matches_status(status: Optional[str], status_filter: str) -> bool:
    """`ongoing` is exactly the `ONGOING` statuses; a session with no status matches only `all`."""
    if status_filter == "all":
        return True
    if status is None:
        return False
    if status_filter == "ongoing":
        return SessionStatus(status) in ONGOING
    return status == status_filter


def count_by_status(statuses: Sequence[Optional[str]]) -> dict[str, int]:
    """One entry per status in the set (zero included), so a strip never has a hole. A session with no
    status is in none of them."""
    counts = {status.value: 0 for status in SessionStatus}
    for status in statuses:
        if status is not None:
            counts[status] = counts.get(status, 0) + 1
    return counts


def count_by_filter(statuses: Sequence[Optional[str]]) -> dict[str, int]:
    """The number of sessions behind each Status option: all, ongoing, handed-over and ended."""
    return {option: sum(matches_status(status, option) for status in statuses) for option in STATUS_FILTERS}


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


def _parse_instant(value: object) -> Optional[datetime]:
    if not isinstance(value, str):
        return None
    try:
        return _aware(datetime.fromisoformat(value.replace("Z", "+00:00")))
    except ValueError:
        return None


def _nothing_since(stamp: object, session_updated_at: object) -> bool:
    """Whether nothing happened in the session after `stamp`. A time that cannot be read counts as nothing."""
    written, updated = _parse_instant(stamp), _parse_instant(session_updated_at)
    return written is None or updated is None or written >= updated


def session_status(
    live_item: Optional[dict[str, Any]], handover: Optional[dict[str, Any]]
) -> tuple[Optional[str], str, Optional[int]]:
    """A session's status, label and Quiet minutes, by `resolve_status`: not live is `ended`, or `handed-over`
    while a handover exists; a live session keeps its running status, and is `handed-over` when idle with one."""
    handover_open = handover is not None and handover.get("open", True)
    if live_item is None:
        status = resolve_status(None, False, handover_open)
        return status.value, status_label(status), None
    live_status = live_item.get("status")
    running = SessionStatus(live_status) if live_status else None
    status = resolve_status(running, True, handover_open)
    quiet = live_item.get("quiet_minutes")
    if status is None:
        return None, live_item["status_label"], quiet
    label = live_item["status_label"] if status is running else status_label(status)
    return status.value, label, quiet


def _handover_failure(
    status: Optional[str], live_item: Optional[dict[str, Any]], failure: Optional[dict[str, Any]]
) -> Optional[dict[str, Any]]:
    """The failed handover attempt a Your turn card shows, while nothing happened in the session since it failed."""
    if failure is None or live_item is None or status != SessionStatus.YOUR_TURN.value:
        return None
    if not _nothing_since(failure["created_at"], live_item.get("updated_at")):
        return None
    return {"created_at": failure["created_at"], "error": failure["error"]}


def claude_field(
    status: Optional[str], updated_at: object, ok_checkpoint_at: Optional[str], zone: Any = None
) -> dict[str, Any]:
    """The card's Claude actions: availability by status, Summarise also off when the session has not
    changed since the latest good summary (a cheap proxy; the estimate gives the exact answer), and
    `again` when Write handover would replace a handover. `run` is the in-flight run (none yet)."""
    reason = claude_call_block_reason(status) or ""
    summarise = {"enabled": not reason, "reason": reason}
    moment = _parse_instant(ok_checkpoint_at)
    if not reason and moment is not None and _nothing_since(ok_checkpoint_at, updated_at):
        summarise = {
            "enabled": False,
            "reason": f"Nothing new was said since the last summary at {moment.astimezone(zone):%H:%M}, so there is nothing to summarise.",
        }
    return {
        "summarise": summarise,
        "write_handover": {
            "enabled": not reason, "reason": reason, "again": status == SessionStatus.HANDED_OVER.value,
        },
        "run": None,
    }


def build_card(
    transcript: Any,
    live_item: Optional[dict[str, Any]],
    handover: Optional[dict[str, Any]],
    checkpoint: Optional[dict[str, Any]],
    checkpoint_count: int,
    flag_count: int,
    handover_failure: Optional[dict[str, Any]] = None,
    ok_checkpoint_at: Optional[str] = None,
    latest_follow_up: Optional[dict[str, Any]] = None,
    handover_view: Optional[dict[str, Any]] = None,
    follow_up: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """One Timeline card. A session with a handover is `handed-over` unless it is running a turn or waiting; one not live and without one is `ended`."""
    status, label, quiet = session_status(live_item, handover)
    return {
        "session_id": transcript.session_id,
        "title": transcript.title,
        "project": transcript.project,
        "git_branch": transcript.git_branch,
        "worktree": transcript.worktree,
        "folder": transcript.folder,
        "folder_exists": transcript.folder_exists,
        "started_at": transcript.started_at.isoformat() if transcript.started_at else None,
        "updated_at": transcript.updated_at.isoformat() if transcript.updated_at else None,
        "why": transcript.first_prompt[:_FIRST_PROMPT_LIMIT],
        "status": status,
        "status_label": label,
        "quiet_minutes": quiet,
        "latest_checkpoint": _checkpoint(checkpoint),
        "checkpoint_count": checkpoint_count,
        "flag_count": flag_count,
        "latest_follow_up": latest_follow_up,
        "follow_up": follow_up or no_links(),
        "handover_failure": _handover_failure(status, live_item, handover_failure),
        "claude": claude_field(
            status, transcript.updated_at.isoformat() if transcript.updated_at else None, ok_checkpoint_at
        ),
        "handover": handover_view or (
            {"created_at": handover["created_at"], "pointer": handover["pointer"]} if handover else None
        ),
    }
