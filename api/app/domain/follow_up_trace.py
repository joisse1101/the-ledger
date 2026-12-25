"""The history of a follow-up: the status its events give, its steps, and the text for tools.

Pure rules, no I/O. An event is a row of `follow_up_events` as a dict. An event with `undone_at` set was taken
back by the user and counts for nothing here.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional, Sequence

FIX_LATER = "fix-later"
BOOKMARK = "bookmark"
HANDOVER = "handover"

WAITING = "waiting"
PICKED_UP_STATUS = "picked-up"
DONE_STATUS = "done"

FLAGGED = "flagged"
HANDOVER_WRITTEN = "handover_written"
PICKED_UP = "picked_up"
LINKED = "linked"
DISMISSED = "dismissed"
DONE = "done"
REOPENED = "reopened"

# The events that name the session that continued the work.
CONTINUING_KINDS = (PICKED_UP, LINKED)
# The events that start the wait again, so an earlier pickup no longer says who continues.
RESTART_KINDS = (HANDOVER_WRITTEN, REOPENED)
# The events Undo may take back.
UNDOABLE_KINDS = (PICKED_UP, LINKED, DISMISSED, DONE, REOPENED)

KIND_LABELS = {FIX_LATER: "Fix later", BOOKMARK: "Bookmark", HANDOVER: "Handover"}
STATUS_LABELS = {WAITING: "Waiting", PICKED_UP_STATUS: "Picked up", DONE_STATUS: "Done"}
ISSUE_STATUS_LABELS = {"not-checked": "Not checked", "open": "Open", "closed": "Closed", "not-planned": "Closed as not planned"}

TITLE_CHARS = 80  # a title made from a note or a text is its first line, cut here

_EVENT_TEXT = {
    FLAGGED: "Flagged",
    HANDOVER_WRITTEN: "Handover written",
    PICKED_UP: "Picked up",
    LINKED: "Linked by hand",
    DISMISSED: "Suggestion declined",
    DONE: "Marked done",
    REOPENED: "Reopened",
}


def title_from(*texts: str) -> str:
    """The first line of the first text that is not blank, cut to `TITLE_CHARS`; "" when all are blank."""
    for text in texts:
        if text.strip():
            return text.strip().splitlines()[0].strip()[:TITLE_CHARS]
    return ""


def counting(events: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """The events that count: the ones not undone, in the order given."""
    return [event for event in events if not event.get("undone_at")]


def status_after(kind: str, events: Sequence[dict[str, Any]]) -> str:
    """The status of a follow-up of `kind` after `events` (oldest first).

    A handover written or a reopen makes it Waiting. A pickup or a link makes a handover Done and a Fix later
    Picked up, and leaves a bookmark as it was. Mark done makes it Done.
    """
    status = WAITING
    for event in counting(events):
        if event["kind"] in RESTART_KINDS:
            status = WAITING
        elif event["kind"] in CONTINUING_KINDS and kind != BOOKMARK:
            status = DONE_STATUS if kind == HANDOVER else PICKED_UP_STATUS
        elif event["kind"] == DONE:
            status = DONE_STATUS
    return status


def continuing_event(events: Sequence[dict[str, Any]]) -> Optional[dict[str, Any]]:
    """The last pickup or link after the last handover or reopen, or None."""
    found = None
    for event in counting(events):
        if event["kind"] in RESTART_KINDS:
            found = None
        elif event["kind"] in CONTINUING_KINDS:
            found = event
    return found


def origin_event(events: Sequence[dict[str, Any]]) -> Optional[dict[str, Any]]:
    """The event that says where the follow-up came from: the first flag or handover that names a session."""
    return next(
        (e for e in counting(events) if e["kind"] in (FLAGGED, HANDOVER_WRITTEN) and e["session_id"]), None
    )


def session_link_events(
    session_id: str, handover: Optional[dict[str, Any]], events: dict[int, list[dict[str, Any]]]
) -> tuple[Optional[dict[str, Any]], Optional[dict[str, Any]]]:
    """Where a session's work went and where it came from, as `(continued_in, continues)` events.

    `handover` is the session's latest handover and `events` the events of the handover follow-ups it can be
    linked through, by follow-up id. `continued_in` is the pickup or link by which another session continued that
    handover. `continues` is the handover written event of the session whose handover this one continues, by the
    newest such pickup or link. Each is None when it does not hold, and a session that continued its own handover
    gives neither.
    """
    own = continuing_event(events.get(handover["follow_up_id"], [])) if handover else None
    continued_in = own if own is not None and own["session_id"] != session_id else None
    found: list[tuple[int, dict[str, Any]]] = []
    for follow_up_events in events.values():
        taken = continuing_event(follow_up_events)
        if taken is None or taken["session_id"] != session_id:
            continue
        written = [
            e for e in counting(follow_up_events) if e["kind"] == HANDOVER_WRITTEN and e["id"] < taken["id"]
        ]
        if written and written[-1]["session_id"] != session_id:
            found.append((taken["id"], written[-1]))
    continues = max(found, key=lambda pair: pair[0])[1] if found else None
    return continued_in, continues


def linked_session(event: Optional[dict[str, Any]], facts: dict[str, dict[str, Any]]) -> Optional[dict[str, Any]]:
    """The session `event` names as a session payload links to it: `{id, session_id, title, deleted}`, where `id`
    is the follow-up; None without an event."""
    if event is None:
        return None
    session = _session(event, facts)
    return {
        "id": event["follow_up_id"], "session_id": session["session_id"], "title": session["title"],
        "deleted": session["deleted"],
    }


def no_links() -> dict[str, Any]:
    """The `follow_up` of a session payload with nothing to say."""
    return {"waiting": None, "continued_in": None, "continues": None}


def _session(event: dict[str, Any], facts: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """The session an event names. `facts` is per session id `{title, status, status_label, folder,
    folder_exists}` as the Timeline shows it now; a session missing from it is deleted, and the title the event
    kept is used."""
    fact = facts.get(event["session_id"])
    return {
        "session_id": event["session_id"],
        "title": (fact or {}).get("title") or event["session_title"],
        "deleted": fact is None,
        "status": (fact or {}).get("status"),
        "status_label": (fact or {}).get("status_label"),
        "folder": (fact or {}).get("folder", ""),
        "folder_exists": bool((fact or {}).get("folder_exists", False)),
    }


def session_of(event: Optional[dict[str, Any]], facts: dict[str, dict[str, Any]]) -> Optional[dict[str, Any]]:
    """The session `event` names, with how and when it came to the follow-up; None without an event."""
    if event is None:
        return None
    return {**_session(event, facts), "how": event["how"], "at": event["created_at"]}


def steps(events: Sequence[dict[str, Any]], facts: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    """The events that count, oldest first, each with its session as it is now and whether Undo may take it
    back (not once the follow-up was reopened after it; the newest reopen itself may be)."""
    kept = counting(events)
    last_reopen = max((i for i, e in enumerate(kept) if e["kind"] == REOPENED), default=-1)
    out = []
    for position, event in enumerate(kept):
        session = _session(event, facts) if event["session_id"] else None
        out.append({
            "id": event["id"],
            "action_id": event["action_id"],
            "kind": event["kind"],
            "how": event["how"],
            "at": event["created_at"],
            "session_id": event["session_id"],
            "session_title": session["title"] if session else "",
            "session_deleted": session["deleted"] if session else False,
            "session_status": session["status"] if session else None,
            "session_status_label": session["status_label"] if session else None,
            "pointer": event["pointer"],
            "undoable": event["kind"] in UNDOABLE_KINDS and position >= last_reopen,
        })
    return out


def _utc_text(value: str) -> str:
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return value
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def trace_text(
    follow_up: dict[str, Any], current_session: Optional[dict[str, Any]], history: Sequence[dict[str, Any]]
) -> str:
    """The "For tools" text: the follow-up, the session that continues it and its steps, in UTC. The page shows
    the same facts in local time."""
    lines = [
        f"follow-up: {follow_up['title']} (FU-{follow_up['id']})",
        f"kind: {KIND_LABELS[follow_up['kind']]}",
        f"status: {STATUS_LABELS[follow_up['status']]}",
    ]
    lines.extend(
        f"linked issue: {issue['label']}, {issue['url']}, {ISSUE_STATUS_LABELS[issue['status']]}"
        for issue in follow_up["issues"]
    )
    if current_session is not None:
        lines.append(f"current session: {current_session['session_id']}")
    lines.append("steps:")
    for step in history:
        text = _EVENT_TEXT[step["kind"]]
        if step["session_id"]:
            text += f", session {step['session_id']}"
        lines.append(f"- {text}, {_utc_text(step['at'])}")
    return "\n".join(lines)
