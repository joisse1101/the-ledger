"""The issue a handover creates and what happens to it: creating or joining it, finding a resume, linking a
session by hand, and the trace and its text.

Everything that writes here is for this PC: the routes check locality, and the only automatic writer is
`reconcile`, which the live snapshot's refresh calls. Reading an issue or its trace never records anything.
Nothing in this module calls Claude.
"""

from __future__ import annotations

import logging
import re
import sqlite3
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Iterable, Optional

from app.core import headless
from app.core.log_context import log_event
from app.domain import issue_trace
from app.repositories import claude_transcripts, session_log_store as store
from app.repositories.db import queries
from app.services import session_log_service
from app.services.errors import Conflict, InvalidInput, NotFound, ServiceError

logger = logging.getLogger(__name__)

TITLE_PREFIX = "Resume: "
DESCRIPTION = (
    "The work was saved and paused. Next step: resume from the handover. Created with the handover, "
    "with no Claude call."
)
NOT_FOUND = "Session not found. It may have ended or been deleted."
# A same-session resume with no stored message count counts only when the transcript moved on this long after
# the handover was written, so the write itself never looks like a resume.
SAME_SESSION_SLACK = timedelta(seconds=60)
# Transcripts are scanned for a new session at most this often; live sessions are checked on every call.
TRANSCRIPT_SCAN_SECONDS = 30
_RUNNING = frozenset({"working", "working-in-background", "needs-you"})

_last_scan = 0.0


def _stamp() -> str:
    return datetime.now(timezone.utc).isoformat()


def _status_of(issue: dict[str, Any], events: list[dict[str, Any]]) -> str:
    return issue_trace.status_after(events, issue_trace.base_status(issue["issue_url"]))


def _title_of(transcript: Any, session_id: str) -> str:
    if transcript is None:
        return session_id
    return transcript.title or transcript.first_prompt[:60] or session_id


def _brief(issue: dict[str, Any]) -> dict[str, Any]:
    return {"id": issue["id"], "title": issue["title"], "status": issue["status"]}


def _create_or_join(session_id: str, handover: dict[str, Any]) -> dict[str, Any]:
    """The resume issue of `handover`: the unresolved handover issue the session belongs to, else a new one."""
    transcript = next(iter(claude_transcripts.load_transcripts([session_id])), None)
    title = _title_of(transcript, session_id)
    now = _stamp()
    existing = store.unresolved_handover_issue_of(session_id)
    if existing is not None:
        return store.add_event(
            existing, issue_trace.HANDOVER_WRITTEN, "ledger", session_id, title, handover["pointer"], now,
            _status_of, handover_id=handover["id"],
        )
    repo = transcript.project if transcript is not None else ""
    return store.create_handover_issue(
        f"{TITLE_PREFIX}{title}", DESCRIPTION, repo, now, handover["id"], session_id, title, handover["pointer"]
    )


def create_for_handover(session_id: str, handover: dict[str, Any]) -> dict[str, Any]:
    """The hook after a handover is saved: `{id, title, status}`, or `{"error": reason}`. Never raises, so a
    failed issue never undoes the handover."""
    try:
        return _brief(_create_or_join(session_id, handover))
    except (sqlite3.Error, ServiceError) as err:
        log_event(logger, logging.WARNING, "handover.issue_failed", "A handover issue could not be created",
                  error_type=type(err).__name__)
        return {"error": "The issue could not be created."}


def retry_issue(session_id: str) -> dict[str, Any]:
    """Create the issue of a session's latest handover when it has none. Idempotent: a handover that has an
    issue returns it. NotFound without a handover; Conflict when the issue cannot be created."""
    handover = store.latest_handover(session_id)
    if handover is None:
        raise NotFound(f"Session {session_id} has no handover")
    if handover["issue_id"]:
        return _brief(store.get_issue(handover["issue_id"]))
    result = create_for_handover(session_id, handover)
    if "error" in result:
        raise Conflict(result["error"])
    return result


def link_by_hand(issue_id: int, session_id: str, role: str = "working") -> dict[str, Any]:
    """Link a session to an issue by hand. A handover issue gets a `linked` event (and becomes Resumed); any
    other issue keeps the plain working-session link."""
    issue = store.get_issue(issue_id)
    if issue is None:
        raise NotFound(f"Unknown issue {issue_id}")
    if role not in store.LINK_ROLES:
        raise InvalidInput(f"role must be one of {', '.join(store.LINK_ROLES)}")
    try:
        session_log_service.require_session(session_id)
    except NotFound as err:
        raise NotFound(NOT_FOUND) from err
    events = store.list_events([issue_id]).get(issue_id, [])
    if not issue_trace.is_handover_issue(events):
        return session_log_service.link_session(issue_id, session_id, role)
    if issue["status"] == "closed":
        raise Conflict("This issue is resolved. Reopen it first.")
    carriers = [e for e in events if e["kind"] in issue_trace.CARRIER_KINDS]
    if issue["status"] == "resumed" and carriers and carriers[-1]["session_id"] == session_id:
        raise Conflict("Already linked")
    transcript = next(iter(claude_transcripts.load_transcripts([session_id])), None)
    store.add_event(
        issue_id, issue_trace.LINKED, "hand", session_id, _title_of(transcript, session_id), "", _stamp(), _status_of
    )
    return session_log_service.get_issue(issue_id)


def remove_link(issue_id: int, event_id: int) -> dict[str, Any]:
    """Remove a link made by hand; the issue returns to the status its remaining events give."""
    event = next((e for e in store.list_events([issue_id]).get(issue_id, []) if e["id"] == event_id), None)
    if event is None:
        raise NotFound(f"Issue {issue_id} has no event {event_id}")
    if event["kind"] != issue_trace.LINKED:
        raise Conflict("Only a link made by hand can be removed")
    store.delete_event(issue_id, event_id, _stamp(), _status_of)
    return session_log_service.get_issue(issue_id)


def trace(issue_id: int) -> dict[str, Any]:
    """Where an issue went, for the route and the MCP tool: the issue, the session that carries it now (or last
    did), its events oldest first, the evidence count and the "For tools" text in UTC. Reads only, and carries
    no handover text. An issue that is not a handover issue has no session and only its resolve and reopen events."""
    issue = session_log_service.get_issue(issue_id)
    if issue["trace"] is not None:
        events, current = issue["trace"]["events"], issue["trace"]["current_session"]
        trace_body = issue["trace"]
    else:
        events = [{**e, "label_kind": e["kind"], "how": "you", "session_title": "", "pointer": ""} for e in issue["events"]]
        current, trace_body = None, {"current_session": None, "events": [
            {"label_kind": e["kind"], "at": e["at"], "session_id": None} for e in issue["events"]
        ]}
    return {
        "issue": {
            "id": issue["id"], "title": issue["title"], "status": issue["status"], "repo": issue["repo"],
            "issue_url": issue["issue_url"],
        },
        "current_session": current,
        "events": [
            {
                "kind": e["label_kind"], "at": e["at"], "how": e["how"], "session_id": e["session_id"],
                "session_title": e["session_title"], "handover_file": e["pointer"],
            }
            for e in events
        ],
        "evidence_count": issue["evidence_count"],
        "markdown": issue_trace.trace_text(issue, trace_body),
    }


# ---- Finding a resume ----


def _instant(value: Any) -> Optional[datetime]:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if not isinstance(value, str):
        return None
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def _carries_issue(first_prompt: str, issue_id: int, pointer: str) -> bool:
    if re.search(rf"Ledger issue #{issue_id}\b", first_prompt):
        return True
    return bool(pointer) and pointer in first_prompt


def _same_session_resumed(handover: dict[str, Any], transcript: Any, live: Optional[dict[str, Any]]) -> bool:
    """Whether the session that wrote the handover took a new message after it, or runs a turn now."""
    if live is not None and live.get("status") in _RUNNING:
        return True
    if transcript is None:
        return False
    if handover["message_count"] is not None:
        return transcript.message_count > handover["message_count"]
    written, updated = _instant(handover["created_at"]), _instant(transcript.updated_at)
    return written is not None and updated is not None and updated > written + SAME_SESSION_SLACK


def _new_session(issue: dict[str, Any], handover: dict[str, Any], candidates: Iterable[dict[str, Any]]):
    """The first session, other than the handover's, that started after it with the resume prompt as its
    first prompt, as `{session_id, title, started_at}`."""
    written = _instant(handover["created_at"])
    found = []
    for candidate in candidates:
        started = _instant(candidate["started_at"])
        if candidate["session_id"] == handover["session_id"] or started is None or (written and started < written):
            continue
        if _carries_issue(candidate["first_prompt"], issue["id"], handover["pointer"]):
            found.append((started, candidate))
    return min(found, key=lambda pair: pair[0])[1] if found else None


def _candidates(live_items: Iterable[dict[str, Any]], scan_transcripts: bool) -> list[dict[str, Any]]:
    """Sessions that could carry an issue: the live ones, and (when asked) every stored transcript that is
    not one of the Ledger's own headless runs."""
    found: dict[str, dict[str, Any]] = {}
    if scan_transcripts:
        for row in queries.fetch_transcripts():
            if headless.is_headless_cwd(row["cwd"]):
                continue
            found[row["session_id"]] = {
                "session_id": row["session_id"], "title": row["title"], "first_prompt": row["first_prompt"],
                "started_at": row["started_at"],
            }
    for item in live_items:
        if headless.is_headless_cwd(item.get("cwd")):
            continue
        found[item["session_id"]] = {
            "session_id": item["session_id"], "title": item.get("title") or "",
            "first_prompt": item.get("first_prompt") or "", "started_at": item.get("started_at"),
        }
    return list(found.values())


def reconcile(live_items: Optional[list[dict[str, Any]]] = None, *, force: bool = False) -> int:
    """Move each Handed over issue to Resumed when a resume shows. Returns how many moved.

    `live_items` are the live snapshot's items (they carry the first prompt and the status the moment a
    session starts). Stored transcripts are scanned at most every `TRANSCRIPT_SCAN_SECONDS` (always with
    `force`). Idempotent: once an issue is Resumed it is not looked at again; a later handover re-arms it.
    """
    global _last_scan
    issues = store.list_issues(status="handed-over")
    if not issues:
        return 0
    events = store.list_events([issue["id"] for issue in issues])
    live = {item["session_id"]: item for item in live_items or []}
    now = time.monotonic()
    scan = force or now - _last_scan >= TRANSCRIPT_SCAN_SECONDS
    if scan:
        _last_scan = now
    candidates = _candidates(live.values(), scan)
    moved = 0
    for issue in issues:
        if not issue_trace.is_handover_issue(events.get(issue["id"], [])):
            continue
        handover = store.latest_handover_of_issue(issue["id"])
        if handover is None:
            continue
        session_id = handover["session_id"]
        transcript = next(iter(claude_transcripts.load_transcripts([session_id])), None) if scan or live else None
        if _same_session_resumed(handover, transcript, live.get(session_id)):
            how, who, title, at = "session_id", session_id, _title_of(transcript, session_id), _stamp()
        else:
            other = _new_session(issue, handover, candidates)
            if other is None:
                continue
            how, who, title, at = "prompt", other["session_id"], other["title"] or other["session_id"], None
            at = _instant(other["started_at"]).isoformat()
        store.add_event(issue["id"], issue_trace.RESUMED, how, who, title, "", at, _status_of)
        log_event(logger, logging.INFO, "issue.resumed", "A handover issue was resumed", issue=issue["id"], how=how)
        moved += 1
    return moved
