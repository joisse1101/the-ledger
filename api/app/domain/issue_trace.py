"""The trace of an issue: what happened to it, oldest first, and the status those events give.

Pure rules, no I/O. An event is a dict with `id`, `kind`, `how`, `session_id`, `session_title`, `pointer` and
`created_at` (see `issue_events`). Kinds: `handover_written`, `resumed`, `linked` (by hand), `resolved`,
`reopened`.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional, Sequence

HANDOVER_WRITTEN = "handover_written"
RESUMED = "resumed"
LINKED = "linked"
RESOLVED = "resolved"
REOPENED = "reopened"

# The events that put a session on the issue: it wrote a handover, resumed the work or was linked by hand.
SESSION_KINDS = (HANDOVER_WRITTEN, RESUMED, LINKED)
# The events that make a session the carrier (the one that holds the work now).
CARRIER_KINDS = (RESUMED, LINKED)

STATUS_LABELS = {
    "open": "Open",
    "handed-over": "Handed over",
    "resumed": "Resumed",
    "written": "Filed as issue",
    "closed": "Resolved",
}


def base_status(issue_url: str) -> str:
    """The status of an issue with no events: Filed as issue once it has a link, else Open."""
    return "written" if issue_url else "open"


def status_after(events: Sequence[dict[str, Any]], base: str) -> str:
    """The issue's status after `events` (oldest first), starting from `base`.

    A handover puts it back to Handed over; a resume or a hand link makes it Resumed; Mark resolved closes it
    and Reopen restores what it was before it was resolved.
    """
    status = base
    before_resolve = base
    for event in events:
        kind = event["kind"]
        if kind == HANDOVER_WRITTEN:
            status = "handed-over"
        elif kind in CARRIER_KINDS:
            status = "resumed"
        elif kind == RESOLVED:
            before_resolve, status = status, "closed"
        elif kind == REOPENED:
            status = before_resolve
    return status


def is_handover_issue(events: Sequence[dict[str, Any]]) -> bool:
    return any(event["kind"] == HANDOVER_WRITTEN for event in events)


def _label_kind(event: dict[str, Any], handovers_before: int) -> str:
    if event["kind"] == HANDOVER_WRITTEN and handovers_before > 0:
        return "handed_over_again"
    return event["kind"]


def current_carrier_event(events: Sequence[dict[str, Any]]) -> Optional[dict[str, Any]]:
    """The event that names the session holding the work: the last resume or hand link, else the last handover."""
    carriers = [e for e in events if e["kind"] in CARRIER_KINDS]
    if carriers:
        return carriers[-1]
    handovers = [e for e in events if e["kind"] == HANDOVER_WRITTEN]
    return handovers[-1] if handovers else None


def build_trace(
    status: str, events: Sequence[dict[str, Any]], facts: dict[str, dict[str, Any]]
) -> dict[str, Any]:
    """The trace the Issues view and the tools read.

    `facts` is per session id `{title, status, status_label, exists}` as the Timeline shows it now; a
    session missing from it is deleted. The event's own title (a snapshot) is used when the session is gone.
    """
    handovers_seen = 0
    out = []
    for event in events:
        session_id = event["session_id"]
        fact = facts.get(session_id) if session_id else None
        item = {
            "id": event["id"],
            "kind": event["kind"],
            "label_kind": _label_kind(event, handovers_seen),
            "at": event["created_at"],
            "how": event["how"],
            "session_id": session_id,
            "session_title": (fact or {}).get("title") or event["session_title"],
            "session_deleted": bool(session_id) and not (fact or {}).get("exists", False),
            "session_status": (fact or {}).get("status"),
            "session_status_label": (fact or {}).get("status_label"),
            "pointer": event["pointer"],
            "removable": event["kind"] == LINKED,
        }
        if event["kind"] == HANDOVER_WRITTEN:
            handovers_seen += 1
        out.append(item)
    carrier = current_carrier_event(events)
    current = None
    if carrier is not None:
        session_id = carrier["session_id"]
        fact = facts.get(session_id)
        current = {
            "session_id": session_id,
            "title": (fact or {}).get("title") or carrier["session_title"],
            "status": (fact or {}).get("status"),
            "status_label": (fact or {}).get("status_label"),
            "deleted": not (fact or {}).get("exists", False),
            "how": carrier["how"],
            "folder": (fact or {}).get("folder", ""),
            "folder_exists": bool((fact or {}).get("folder_exists", False)),
        }
    resumed = status == "resumed"
    ended = resumed and current is not None and current["status"] == "ended"
    return {
        "current_session": current,
        "now_in": resumed,
        "hint": "carrier_ended" if ended else None,
        "events": out,
    }


def _utc_text(value: str) -> str:
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return value
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


_EVENT_TEXT = {
    "handover_written": "Handover written, session {session}",
    "handed_over_again": "Handed over again, session {session}",
    "resumed": "Resumed in session {session}",
    "linked": "Linked by hand, session {session}",
    "resolved": "Marked resolved",
    "reopened": "Reopened",
}


def trace_text(issue: dict[str, Any], trace: dict[str, Any]) -> str:
    """The "For tools" text: the issue, its status, the current session and the events, in UTC. The page
    renders the same facts in local time."""
    lines = [
        f"issue: {issue['title']} (#{issue['id']})",
        f"status: {STATUS_LABELS.get(issue['status'], issue['status'])}",
    ]
    current = trace["current_session"]
    if current is not None:
        lines.append(f"current session: {current['session_id']}")
    lines.append("events:")
    for event in trace["events"]:
        text = _EVENT_TEXT[event["label_kind"]].format(session=event["session_id"])
        lines.append(f"- {text}, {_utc_text(event['at'])}")
    return "\n".join(lines)
