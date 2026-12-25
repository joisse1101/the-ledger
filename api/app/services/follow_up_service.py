"""Follow-ups: making a handover's or a session's, finding a pickup, linking a session by hand, Mark done,
Reopen, the answer to a suggestion, Mark done and Undo of several at once, Undo, Restore, and reading them.

Everything that writes here is for this PC: the routes check locality, and the only automatic writer is
`reconcile`, which `pickup_loop` calls while the backend runs. Reading a follow-up or its trace never records
anything.
Nothing in this module calls Claude.
"""

from __future__ import annotations

import asyncio
import logging
import re
import sqlite3
import time
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Iterable, Optional

from app import deps
from app.core import headless
from app.core.linked_issue import IssueRef
from app.core.log_context import log_event
from app.domain import follow_up_trace as trace_rules, session_naming, timeline
from app.domain.session_status import SessionStatus
from app.repositories import (
    checkpoint_flag_store, claude_transcripts, linked_issue_store, message_flag_store, note_store,
    session_log_store as store,
)
from app.repositories.db import queries
from app.services import session_log_service, suggestion_service
from app.services.errors import Conflict, InvalidInput, NotFound, ServiceError

logger = logging.getLogger(__name__)

SESSION_NOT_FOUND = "Session not found. It may have ended or been deleted."
HANDOVER_FAILED = "The follow-up could not be created."
SUGGESTION_CHANGED = "The suggestion changed. Reload and try again."
SET_CHANGED = "Some handovers changed, so nothing was marked done. Check the list and try again."
CANNOT_UNDO = "This can no longer be undone"
# Saves the flag of the point a handover was made from: the open transaction, the follow-up's id and the time.
AddPoint = Callable[[sqlite3.Connection, int, str], object]
# The kinds a session can be flagged as by hand; a handover's follow-up comes only from a handover.
FLAG_KINDS = (trace_rules.FIX_LATER, trace_rules.BOOKMARK)
# A handover's `source` when the session saved it itself, and the statuses of a live session that runs no turn.
SESSION_SOURCE = "session"
_IDLE_STATUSES = (SessionStatus.YOUR_TURN.value, SessionStatus.HANDED_OVER.value)
# A same-session pickup with no stored message count counts only when the transcript moved on this long after
# the event the wait started at, so writing the handover never looks like a pickup.
SAME_SESSION_SLACK = timedelta(seconds=60)
# Transcripts are scanned for a new session at most this often; live sessions are checked on every call.
TRANSCRIPT_SCAN_SECONDS = 30
# How often the background loop looks for a pickup.
PICKUP_INTERVAL_SECONDS = 5

_last_scan = 0.0
# Session id -> (change time and size of its transcript file, the messages counted then), for the open sessions
# with a Waiting handover. Lets a pass every few seconds read a file only when it changed.
_live_counts: dict[str, tuple[tuple[int, int], int]] = {}


def _stamp() -> str:
    return datetime.now(timezone.utc).isoformat()


def _status_of(follow_up: dict[str, Any], events: list[dict[str, Any]]) -> str:
    return trace_rules.status_after(follow_up["kind"], events)


def _events_of(follow_up_id: int) -> list[dict[str, Any]]:
    """Every event of one follow-up, undone ones included, oldest first."""
    return store.list_events([follow_up_id]).get(follow_up_id, [])


def _brief(follow_up: dict[str, Any]) -> dict[str, Any]:
    return {"id": follow_up["id"], "title": follow_up["title"], "status": follow_up["status"]}


def require(follow_up_id: int) -> dict[str, Any]:
    """The stored follow-up row; NotFound when there is none."""
    follow_up = store.get_follow_up(follow_up_id)
    if follow_up is None:
        raise NotFound(f"Unknown follow-up {follow_up_id}")
    return follow_up


def _transcript(session_id: str) -> Any:
    return next(iter(claude_transcripts.load_transcripts([session_id])), None)


def session_facts_for_flag(session_id: str) -> tuple[str, str]:
    """`(title, project)` of a session, as a follow-up and its events keep them. A live session with no
    transcript yet answers from the live list."""
    transcript = _transcript(session_id)
    if transcript is not None:
        return session_naming.title_of(transcript, session_id), transcript.project
    item = next((i for i in deps.live.get() if i["session_id"] == session_id), None) or {}
    return item.get("title") or session_id, item.get("project") or ""


# ---- Making follow-ups ----


def _waiting_handover_written_by(session_id: str) -> Optional[dict[str, Any]]:
    """The Waiting handover follow-up this session wrote the handover of. A session that only continued
    someone else's handover has none."""
    for follow_up in store.list_follow_ups(trace_rules.WAITING, trace_rules.HANDOVER, session_id):
        written = [
            e for e in trace_rules.counting(_events_of(follow_up["id"]))
            if e["kind"] == trace_rules.HANDOVER_WRITTEN
        ]
        if written and written[-1]["session_id"] == session_id:
            return follow_up
    return None


def _make_or_update(
    session_id: str, handover: dict[str, Any], note: str = "", add_point: Optional[AddPoint] = None
) -> dict[str, Any]:
    if handover.get("follow_up_id"):
        return require(handover["follow_up_id"])
    title, project = session_facts_for_flag(session_id)
    # Dated at the handover, not now, so a retry still finds a session that started in between.
    written_at = handover["created_at"]
    event = store.NewEvent(
        trace_rules.HANDOVER_WRITTEN, "ledger", session_id, title, pointer=handover["pointer"]
    )
    attach = None if add_point is None else (lambda conn, follow_up_id: add_point(conn, follow_up_id, written_at))
    waiting = _waiting_handover_written_by(session_id)
    if waiting is None:
        new = store.NewFollowUp(trace_rules.HANDOVER, title, note=note, project=project)
        return store.create_handover_follow_up(new, handover["id"], event, written_at, attach=attach)
    return store.add_event(
        waiting["id"], store.new_action_id(), event, written_at, _status_of, handover_id=handover["id"],
        title=title, note=note or None, attach=attach,
    )


def create_for_handover(
    session_id: str, handover: dict[str, Any], note: str = "", add_point: Optional[AddPoint] = None
) -> dict[str, Any]:
    """The hook after a handover is saved: makes the session's handover follow-up, or updates the Waiting one it
    wrote before, with the user's `note` and the flag of the point they named, all in one transaction. A point
    that was flagged while the handover was written is left to that flag. Returns `{id, title, status}`, or
    `{"error": reason}`. Never raises, so a failed follow-up never undoes the handover."""
    try:
        try:
            return _brief(_make_or_update(session_id, handover, note, add_point))
        except sqlite3.IntegrityError:
            if add_point is None:
                raise
            log_event(logger, logging.WARNING, "follow_up.point_not_flagged", "The point of a handover was not flagged")
            return _brief(_make_or_update(session_id, handover, note))
    except (sqlite3.Error, ServiceError) as err:
        log_event(logger, logging.WARNING, "follow_up.handover_failed", "A handover follow-up could not be created",
                  error_type=type(err).__name__)
        return {"error": HANDOVER_FAILED}


def save_handover(session_id: str, text: str, pointer: str = "") -> dict[str, Any]:
    """Save a given handover text and make its follow-up, as every handover does. Returns `{handover, follow_up}`;
    `follow_up` is what `create_for_handover` gave. The Claude run saves through its own path and hook."""
    transcript = _transcript(session_id)
    count = claude_transcripts.current_message_count(transcript) if transcript is not None else None
    handover = session_log_service.save_handover(session_id, text, pointer, message_count=count)
    return {"handover": handover, "follow_up": create_for_handover(session_id, handover)}


def retry_handover_follow_up(session_id: str) -> dict[str, Any]:
    """Make the follow-up of a session's latest handover when it has none; return the existing one when it has.
    NotFound without a handover; Conflict when it cannot be made."""
    handover = store.latest_handover(session_id)
    if handover is None:
        raise NotFound(f"Session {session_id} has no handover")
    result = create_for_handover(session_id, handover)
    if "error" in result:
        raise Conflict(result["error"])
    return result


def flag_session(
    session_id: str, kind: str, note: str = "", title: str = "", issues: tuple[IssueRef, ...] = (),
) -> dict[str, Any]:
    """Flag a session itself as Fix later or Bookmark, linked to `issues`. Returns `{"follow_up", "action_id"}`."""
    if kind not in FLAG_KINDS:
        raise InvalidInput(f"kind must be one of {', '.join(FLAG_KINDS)}")
    session_log_service.require_session(session_id)
    session_title, project = session_facts_for_flag(session_id)
    action_id = store.new_action_id()
    new = store.NewFollowUp(
        kind, trace_rules.title_from(title, note, session_title), note=note.strip(), project=project, issues=issues
    )
    event = store.NewEvent(trace_rules.FLAGGED, "you", session_id, session_title)
    saved = store.create_follow_up(new, event, _stamp(), action_id)
    log_event(logger, logging.INFO, "follow_up.flagged", "A session was flagged", follow_up=saved["id"], kind=kind)
    return {"follow_up": get_follow_up(saved["id"]), "action_id": action_id}


# ---- What the user does ----


def _record(follow_up_id: int, event: store.NewEvent) -> dict[str, Any]:
    """Store one user action and answer with the follow-up and the id Undo takes."""
    action_id = store.new_action_id()
    store.add_event(follow_up_id, action_id, event, _stamp(), _status_of)
    return {"follow_up": get_follow_up(follow_up_id), "action_id": action_id}


def link(follow_up_id: int, session_id: str) -> dict[str, Any]:
    """Link a session to a follow-up by hand. Returns `{"follow_up", "action_id"}`."""
    follow_up = require(follow_up_id)
    if follow_up["status"] == trace_rules.DONE_STATUS:
        raise Conflict("This follow-up is done. Reopen it first.")
    try:
        session_log_service.require_session(session_id)
    except NotFound as err:
        raise NotFound(SESSION_NOT_FOUND) from err
    current = trace_rules.continuing_event(_events_of(follow_up_id))
    if current is not None and current["session_id"] == session_id:
        raise Conflict("Already linked")
    title, _ = session_facts_for_flag(session_id)
    return _record(follow_up_id, store.NewEvent(trace_rules.LINKED, "hand", session_id, title))


def _record_checked(events: dict[int, list[store.NewEvent]], check: store.Check) -> str:
    """Store one user action on the follow-ups of `events` when `check` passes. Returns its action id."""
    action_id = store.new_action_id()
    store.add_checked_events(events, action_id, _stamp(), _status_of, check)
    return action_id


def _suggested_session_ids(
    rows: list[dict[str, Any]], events: dict[int, list[dict[str, Any]]]
) -> dict[int, str]:
    return {key: value["session_id"] for key, value in suggestion_service.suggestions(rows, events).items()}


def _record_on_suggestion(follow_up_id: int, session_id: str, events: list[store.NewEvent]) -> dict[str, Any]:
    """Store one user action on the suggested session; Conflict, with nothing changed, when `session_id` is no
    longer the suggestion."""
    def check(rows: dict[int, Any], stored: dict[int, list[dict[str, Any]]]) -> None:
        if _suggested_session_ids(list(rows.values()), stored).get(follow_up_id) != session_id:
            raise Conflict(SUGGESTION_CHANGED)

    action_id = _record_checked({follow_up_id: events}, check)
    return {"follow_up": get_follow_up(follow_up_id), "action_id": action_id}


def mark_done(follow_up_id: int, link_session_id: Optional[str] = None) -> dict[str, Any]:
    """Close a follow-up that is not Done. With `link_session_id`, the suggestion the page showed, link that
    session too, as one action. Returns `{"follow_up", "action_id"}`."""
    if require(follow_up_id)["status"] == trace_rules.DONE_STATUS:
        raise Conflict("This follow-up is already done")
    if link_session_id is None:
        return _record(follow_up_id, store.NewEvent(trace_rules.DONE, "you"))
    titles = _titles_of([link_session_id])
    return _record_on_suggestion(follow_up_id, link_session_id, _done_events(link_session_id, titles))


def _titles_of(session_ids: list[str]) -> dict[str, str]:
    """The title of each session that has a transcript. A suggested session always has one."""
    if not session_ids:
        return {}
    return {
        t.session_id: session_naming.title_of(t, t.session_id)
        for t in claude_transcripts.load_transcripts(session_ids)
    }


def _done_events(link_session_id: Optional[str], titles: dict[str, str]) -> list[store.NewEvent]:
    done = store.NewEvent(trace_rules.DONE, "you")
    if link_session_id is None:
        return [done]
    title = titles.get(link_session_id, link_session_id)
    return [store.NewEvent(trace_rules.LINKED, "hand", link_session_id, title), done]


def mark_all_done(items: list[tuple[int, Optional[str]]]) -> dict[str, Any]:
    """Close several Waiting handovers as one action, all or none. Each item is a follow-up id and, when the
    user confirmed one, the suggested session to link. Returns `{"follow_ups", "action_id"}`."""
    links = dict(items)
    if not items:
        raise InvalidInput("Choose at least one handover")
    if len(links) != len(items):
        raise InvalidInput("A follow-up is listed twice")
    titles = _titles_of(sorted({session_id for session_id in links.values() if session_id is not None}))

    def check(rows: dict[int, Any], stored: dict[int, list[dict[str, Any]]]) -> None:
        for follow_up_id, row in rows.items():
            if row is None:
                raise NotFound(f"Unknown follow-up {follow_up_id}")
        if any(row["kind"] != trace_rules.HANDOVER for row in rows.values()):
            raise InvalidInput("Only handovers can be marked done together")
        suggested = _suggested_session_ids(list(rows.values()), stored)
        conflicts = []
        for follow_up_id, row in rows.items():
            session_id = links[follow_up_id]
            reason = None
            if row["status"] != trace_rules.WAITING:
                reason = "not-waiting"
            elif session_id is not None and suggested.get(follow_up_id) != session_id:
                reason = "suggestion-changed"
            if reason is not None:
                conflicts.append({"id": follow_up_id, "title": row["title"], "reason": reason})
        if conflicts:
            error = Conflict(SET_CHANGED)
            error.fields = {"conflicts": conflicts}
            raise error

    events = {follow_up_id: _done_events(session_id, titles) for follow_up_id, session_id in items}
    action_id = _record_checked(events, check)
    log_event(logger, logging.INFO, "follow_up.marked_all_done", "Handovers were marked done", count=len(items))
    return {"follow_ups": _views_by_id(list(links)), "action_id": action_id}


def dismiss(follow_up_id: int, session_id: str) -> dict[str, Any]:
    """The user's no to the suggested session. Returns `{"follow_up", "action_id"}`."""
    require(follow_up_id)
    title, _ = session_facts_for_flag(session_id)
    event = store.NewEvent(trace_rules.DISMISSED, "you", session_id, title)
    return _record_on_suggestion(follow_up_id, session_id, [event])


def _handover_message_counts(follow_up_ids: list[int]) -> dict[int, Optional[int]]:
    """Per follow-up, how many messages the session of its latest handover has now; None when unknown. Reopen
    and Undo keep it, so only a later message counts as that session picking the work up."""
    handovers = store.latest_handovers_of_follow_ups(follow_up_ids)
    # A handover still waiting for its turn to end has no count yet; one taken now would be mid-turn.
    writers = {
        follow_up_id: handover["session_id"]
        for follow_up_id, handover in handovers.items() if not _awaits_count(handover)
    }
    counts = {}  # per session, so a session that wrote several is read once
    if writers:
        for transcript in claude_transcripts.load_transcripts(sorted(set(writers.values()))):
            counts[transcript.session_id] = claude_transcripts.current_message_count(transcript)
    return {follow_up_id: counts.get(writers.get(follow_up_id)) for follow_up_id in follow_up_ids}


def reopen(follow_up_id: int) -> dict[str, Any]:
    """Set a Done follow-up back to Waiting. Returns `{"follow_up", "action_id"}`."""
    if require(follow_up_id)["status"] != trace_rules.DONE_STATUS:
        raise Conflict("Only a done follow-up can be reopened")
    count = _handover_message_counts([follow_up_id])[follow_up_id]
    event = store.NewEvent(trace_rules.REOPENED, "you", message_count=count)
    return _record(follow_up_id, event)


def undo(follow_up_id: int, action_id: str) -> dict[str, Any]:
    """Take back a link, a pickup, a refused suggestion, Mark done or Reopen. Returns `{"follow_up"}`."""
    require(follow_up_id)
    count = _handover_message_counts([follow_up_id])[follow_up_id]
    if store.undo_action(follow_up_id, action_id, _stamp(), _status_of, message_count=count) is None:
        raise Conflict(CANNOT_UNDO)
    return {"follow_up": get_follow_up(follow_up_id)}


def undo_all(action_id: str) -> dict[str, Any]:
    """Take back an action on every follow-up where nothing came after it. Returns `{"follow_ups", "skipped",
    "action_id"}`, where `skipped` names, by id and title, the ones left as they are."""
    follow_up_ids = store.follow_ups_of_action(action_id)
    if not follow_up_ids:
        raise NotFound(f"Unknown action {action_id}")
    undone, passed_over = store.undo_actions(
        action_id, _stamp(), _status_of, _handover_message_counts(follow_up_ids), only_if_last=True
    )
    if not undone:
        raise Conflict(CANNOT_UNDO)
    skipped = [{"id": row["id"], "title": row["title"]} for row in map(require, passed_over)]
    return {"follow_ups": _views_by_id(undone), "skipped": skipped, "action_id": action_id}


def restore(follow_up_id: int, action_id: str) -> dict[str, Any]:
    """Put back a link, a pickup or a refused suggestion right after it was undone. Returns `{"follow_up"}`."""
    require(follow_up_id)
    if store.restore_action(follow_up_id, action_id, _stamp(), _status_of) is None:
        raise Conflict("This can no longer be put back")
    return {"follow_up": get_follow_up(follow_up_id)}


# ---- Reading ----


def _session_facts(session_ids: list[str]) -> dict[str, dict[str, Any]]:
    """The title and status of each session, as its Timeline card shows them. A deleted session is left out."""
    if not session_ids:
        return {}
    live = {item["session_id"]: item for item in deps.live.get()}
    handovers = store.latest_handovers(session_ids)
    facts = {}
    for transcript in claude_transcripts.load_transcripts(session_ids):
        session_id = transcript.session_id
        status, label, _ = timeline.session_status(live.get(session_id), handovers.get(session_id))
        facts[session_id] = {
            "title": session_naming.title_of(transcript, session_id), "status": status, "status_label": label,
            "folder": transcript.folder, "folder_exists": transcript.folder_exists,
        }
    for session_id in session_ids:  # a session with no transcript yet is still there while it is live
        if session_id not in facts and session_id in live:
            item = live[session_id]
            cwd = item.get("cwd")
            facts[session_id] = {
                "title": item.get("title") or session_id, "status": item["status"],
                "status_label": item["status_label"], "folder": cwd or "",
                "folder_exists": bool(cwd) and Path(cwd).is_dir(),
            }
    return facts


def _flag_item(flag: dict[str, Any], facts: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """What a follow-up lists of one flag: where it was and the text kept from it."""
    fact = facts.get(flag["session_id"])
    item = {
        "flag_id": flag["id"], "session_id": flag["session_id"], "session_title": (fact or {}).get("title"),
        "session_deleted": fact is None, "excerpt": flag["excerpt"], "note": flag["note"],
        "flagged_at": flag["created_at"],
    }
    if "message_index" in flag:
        return {
            "type": "message", **item, "message_index": flag["message_index"], "role": flag["role"],
            "kind": flag["kind"], "message_at": flag["message_at"],
        }
    return {
        "type": "checkpoint", **item, "checkpoint_id": flag["checkpoint_id"],
        "row_kind": checkpoint_flag_store.row_kind(flag), "row_at": flag["row_at"],
    }


def _handover_of(
    handover: Optional[dict[str, Any]], facts: dict[str, dict[str, Any]], folders: dict[str, tuple[str, str]]
) -> Optional[dict[str, Any]]:
    """The latest handover of a handover follow-up as a card shows it, with the session that wrote it. None
    for another kind, and when the handover row is gone with its session."""
    if handover is None:
        return None
    session_id = handover["session_id"]
    fact = facts.get(session_id)
    return {
        "session_id": session_id, "session_deleted": fact is None,
        "session_status": (fact or {}).get("status"), "session_status_label": (fact or {}).get("status_label"),
        "folder": (fact or {}).get("folder", ""), "folder_exists": bool((fact or {}).get("folder_exists", False)),
        # The last cwd, not the start folder: the handover file was saved in that folder's project memory.
        **session_log_service.handover_view(handover, *folders[session_id]),
    }


def _waiting_since(follow_up: dict[str, Any], events: list[dict[str, Any]]) -> Optional[str]:
    """When the newest handover note of a Waiting handover was written; None for every other follow-up."""
    if follow_up["kind"] != trace_rules.HANDOVER or follow_up["status"] != trace_rules.WAITING:
        return None
    written = [e for e in trace_rules.counting(events) if e["kind"] == trace_rules.HANDOVER_WRITTEN]
    return written[-1]["created_at"] if written else None


def _issue_view(row: dict[str, Any]) -> dict[str, Any]:
    """One linked issue as every answer carries it."""
    ref = IssueRef(row["provider"], row["host"], row["repo_path"], row["issue_number"])
    return {
        "id": row["id"], "provider": ref.provider, "host": ref.host, "repo": ref.repo_path, "number": ref.number,
        "url": ref.url, "label": ref.label, "status": row["issue_status"], "title": row["issue_title"],
        "error": row["check_error"], "checked_at": row["checked_at"],
    }


def issues_of(follow_up_ids: list[int]) -> dict[int, list[dict[str, Any]]]:
    """The linked issues of each of the follow-ups, in the order they were linked; an empty list for none."""
    rows = linked_issue_store.list_by_follow_ups(follow_up_ids)
    return {follow_up_id: [_issue_view(row) for row in rows.get(follow_up_id, [])] for follow_up_id in follow_up_ids}


def _views(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    ids = [row["id"] for row in rows]
    events = store.list_events(ids)
    message_flags = message_flag_store.list_by_follow_ups(ids)
    checkpoint_flags = checkpoint_flag_store.list_by_follow_ups(ids)
    notes = note_store.list_by_follow_ups(ids)
    issues = issues_of(ids)
    session_ids = {
        item["session_id"]
        for group in (events, message_flags, checkpoint_flags)
        for items in group.values() for item in items if item["session_id"]
    }
    facts = _session_facts(sorted(session_ids))
    suggested = suggestion_service.suggestions(rows, events)
    handovers = store.latest_handovers_of_follow_ups(
        [row["id"] for row in rows if row["kind"] == trace_rules.HANDOVER]
    )
    folders = session_log_service.folders_of(sorted({h["session_id"] for h in handovers.values()}))
    views = []
    for row in rows:
        row_events = events.get(row["id"], [])
        flags = [*message_flags.get(row["id"], []), *checkpoint_flags.get(row["id"], [])]
        flags.sort(key=lambda flag: flag["created_at"])
        views.append({
            **row,
            "issues": issues[row["id"]],
            "flagged_in": trace_rules.session_of(trace_rules.origin_event(row_events), facts),
            "current_session": trace_rules.session_of(trace_rules.continuing_event(row_events), facts),
            "steps": trace_rules.steps(row_events, facts),
            "flags": [_flag_item(flag, facts) for flag in flags],
            "notes": notes.get(row["id"], []),
            "handover": _handover_of(handovers.get(row["id"]), facts, folders),
            "suggestion": suggested.get(row["id"]),
            "waiting_since": _waiting_since(row, row_events),
        })
    return views


def _views_by_id(follow_up_ids: list[int]) -> list[dict[str, Any]]:
    """The views of the given follow-ups, in the order given."""
    rows = {row["id"]: row for row in store.list_follow_ups()}
    return _views([rows[follow_up_id] for follow_up_id in follow_up_ids])


def get_follow_up(follow_up_id: int) -> dict[str, Any]:
    return _views([require(follow_up_id)])[0]


def list_follow_ups(
    status: Optional[str] = None, kind: Optional[str] = None, session_id: Optional[str] = None
) -> list[dict[str, Any]]:
    """Follow-ups newest first, optionally of one status, one kind or one session."""
    if status is not None and status not in store.FOLLOW_UP_STATUSES:
        raise InvalidInput(f"status must be one of {', '.join(store.FOLLOW_UP_STATUSES)}")
    if kind is not None and kind not in store.FOLLOW_UP_KINDS:
        raise InvalidInput(f"kind must be one of {', '.join(store.FOLLOW_UP_KINDS)}")
    return _views(store.list_follow_ups(status, kind, session_id))


def trace(follow_up_id: int) -> dict[str, Any]:
    """A follow-up for tools: what it is, the session that continues it, its steps oldest first and the same
    facts as text. Reads only, and carries no handover text."""
    follow_up = get_follow_up(follow_up_id)
    return {
        "follow_up": {
            "number": follow_up["id"], "kind": follow_up["kind"], "title": follow_up["title"],
            "status": follow_up["status"], "project": follow_up["project"],
            # Without the titles: other people write them, and a tool would hand them to Claude.
            "issues": [{k: v for k, v in issue.items() if k != "title"} for issue in follow_up["issues"]],
        },
        "current_session": follow_up["current_session"],
        "suggestion": follow_up["suggestion"],
        "events": [
            {
                "kind": step["kind"], "at": step["at"], "how": step["how"], "session_id": step["session_id"],
                "session_title": step["session_title"], "handover_file": step["pointer"],
            }
            for step in follow_up["steps"]
        ],
        "markdown": trace_rules.trace_text(follow_up, follow_up["current_session"], follow_up["steps"]),
    }


# ---- Finding a pickup ----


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


def _names_follow_up(first_prompt: str, follow_up_id: int, pointer: str) -> bool:
    # "Ledger issue #n" is the wording of prompts copied before follow-ups.
    if re.search(rf"Ledger (follow-up FU-|issue #){follow_up_id}\b", first_prompt):
        return True
    return bool(pointer) and pointer in first_prompt


def _wait_started(handover: dict[str, Any], events: list[dict[str, Any]]) -> tuple[datetime, Optional[int]]:
    """When the handover's session was last known not to have continued, and how many messages it had then:
    the latest of the handover, a reopen and an undo. A count of None is unknown."""
    points = [(_instant(handover["created_at"]), handover["message_count"])]
    for event in events:
        if event["kind"] == trace_rules.DISMISSED:  # a no to a suggestion, undone or not, says nothing here
            continue
        if event["undone_at"]:
            points.append((_instant(event["undone_at"]), event["message_count"]))
        elif event["kind"] == trace_rules.REOPENED:
            points.append((_instant(event["created_at"]), event["message_count"]))
    # Among equal stamps the highest count is the newest knowledge.
    return max(points, key=lambda point: (point[0], -1 if point[1] is None else point[1]))


def _awaits_count(handover: dict[str, Any]) -> bool:
    """A handover its session saved itself, during a turn that may still be running."""
    return handover["source"] == SESSION_SOURCE and handover["message_count"] is None


def _turn_running(live_item: Optional[dict[str, Any]]) -> bool:
    """False when the session is gone or idle. A status that cannot be read counts as running."""
    return live_item is not None and live_item.get("status") not in _IDLE_STATUSES


def _fill_message_count(handover: dict[str, Any], transcript: Any) -> None:
    """Count the session's messages after its turn: all of them belong to the turn that saved the handover.
    An unreadable file leaves the count unknown, to be tried again."""
    count = claude_transcripts.current_message_count(transcript)
    if count is not None:
        store.set_handover_message_count(handover["id"], count)
        handover["message_count"] = count


def _took_a_new_message(handover: dict[str, Any], events: list[dict[str, Any]], transcript: Any) -> bool:
    if _awaits_count(handover):
        return False
    since, count = _wait_started(handover, events)
    if count is None and handover["source"] == SESSION_SOURCE:
        # A reopen or undo during the turn recorded no count: the one taken after the turn holds.
        count = handover["message_count"]
    if count is not None:
        return transcript.message_count > count
    updated = _instant(transcript.updated_at)
    return updated is not None and updated > since + SAME_SESSION_SLACK


def _prompt_pickup(
    follow_up: dict[str, Any], events: list[dict[str, Any]], candidates: Iterable[dict[str, Any]]
) -> Optional[dict[str, Any]]:
    """The first session that started after the last handover or flag with a first prompt that names the
    follow-up, as `{session_id, title, started_at}`."""
    kept = trace_rules.counting(events)
    sources = [e for e in kept if e["kind"] in (trace_rules.HANDOVER_WRITTEN, trace_rules.FLAGGED)]
    since = _instant(sources[-1]["created_at"]) if sources else None
    pointer = next((e["pointer"] for e in reversed(sources) if e["kind"] == trace_rules.HANDOVER_WRITTEN), "")
    # A session found by its prompt before, even if the user undid it, is never found again.
    passed_over = {e["session_id"] for e in events if e["how"] == "prompt"}
    passed_over |= {e["session_id"] for e in sources}
    current = trace_rules.continuing_event(kept)
    if current is not None:
        passed_over.add(current["session_id"])
    found = []
    for candidate in candidates:
        started = _instant(candidate["started_at"])
        if candidate["session_id"] in passed_over or started is None or (since and started < since):
            continue
        if _names_follow_up(candidate["first_prompt"], follow_up["id"], pointer):
            found.append((started, candidate))
    return min(found, key=lambda pair: pair[0])[1] if found else None


def _candidates(live_items: Iterable[dict[str, Any]], scan_transcripts: bool) -> list[dict[str, Any]]:
    """Sessions that could pick a follow-up up: the live ones, and (when asked) every stored transcript that is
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


def _record_pickup(follow_up_id: int, how: str, session_id: str, title: str, at: str) -> None:
    event = store.NewEvent(trace_rules.PICKED_UP, how, session_id, title)
    store.add_event(follow_up_id, store.new_action_id(), event, at, _status_of)
    log_event(logger, logging.INFO, "follow_up.picked_up", "A follow-up was picked up",
              follow_up=follow_up_id, how=how)


def _with_live_counts(transcripts: dict[str, Any], session_ids: set[str]) -> dict[str, Any]:
    """`transcripts` with the message count of each open session in `session_ids` taken from its file now: the
    snapshot's is as old as the last rescan. A file that cannot be read keeps the snapshot's count."""
    for gone in _live_counts.keys() - session_ids:
        _live_counts.pop(gone, None)
    fresh = dict(transcripts)
    for session_id in session_ids & transcripts.keys():
        transcript = transcripts[session_id]
        try:
            stat = transcript.path.stat()
        except OSError:
            continue
        stamp = (stat.st_mtime_ns, stat.st_size)
        known = _live_counts.get(session_id)
        if known is None or known[0] != stamp:
            count = claude_transcripts.current_message_count(transcript)
            if count is None:
                continue
            known = _live_counts[session_id] = (stamp, count)
        fresh[session_id] = replace(transcript, message_count=known[1])
    return fresh


def reconcile(live_items: Optional[list[dict[str, Any]]] = None, *, force: bool = False) -> int:
    """Record the pickups of Waiting follow-ups. Returns how many were recorded.

    A follow-up of any kind is picked up by a new session whose first prompt names it; a handover also by its
    own session taking a new message. `live_items` are the live snapshot's items (they carry the first prompt
    the moment a session starts). Stored transcripts are scanned at most every `TRANSCRIPT_SCAN_SECONDS`
    (always with `force`).
    """
    global _last_scan
    waiting = store.list_follow_ups(status=trace_rules.WAITING)
    if not waiting:
        return 0
    events = store.list_events([follow_up["id"] for follow_up in waiting])
    live = {item["session_id"]: item for item in live_items or []}
    now = time.monotonic()
    scan = force or now - _last_scan >= TRANSCRIPT_SCAN_SECONDS
    if scan:
        _last_scan = now
    candidates = _candidates(live.values(), scan)
    handovers = {
        follow_up["id"]: store.latest_handover_of_follow_up(follow_up["id"])
        for follow_up in waiting if follow_up["kind"] == trace_rules.HANDOVER
    }
    writers = sorted({handover["session_id"] for handover in handovers.values() if handover})
    transcripts = {}
    pending = any(handover and _awaits_count(handover) for handover in handovers.values())
    if writers and (scan or live or pending):
        transcripts = {t.session_id: t for t in claude_transcripts.load_transcripts(writers)}
        transcripts = _with_live_counts(transcripts, {
            handover["session_id"] for handover in handovers.values()
            if handover and handover["session_id"] in live and not _awaits_count(handover)
        })
    recorded = 0
    for follow_up in waiting:
        own_events = events.get(follow_up["id"], [])
        other = _prompt_pickup(follow_up, own_events, candidates)
        if other is not None:
            _record_pickup(
                follow_up["id"], "prompt", other["session_id"], other["title"] or other["session_id"],
                _instant(other["started_at"]).isoformat(),
            )
            recorded += 1
            continue
        handover = handovers.get(follow_up["id"])
        transcript = transcripts.get(handover["session_id"]) if handover else None
        # Without a live list (`live_items` is None) nothing says whether the turn has ended.
        if (
            transcript is not None and live_items is not None and _awaits_count(handover)
            and not _turn_running(live.get(handover["session_id"]))
        ):
            _fill_message_count(handover, transcript)
        if transcript is not None and _took_a_new_message(handover, own_events, transcript):
            session_id = handover["session_id"]
            _record_pickup(
                follow_up["id"], "session_id", session_id,
                session_naming.title_of(transcript, session_id), _stamp(),
            )
            recorded += 1
    return recorded


def find_pickups() -> int:
    """One pass of the background loop. Returns how many pickups were recorded; with nothing Waiting it reads
    no live session and records nothing."""
    if not store.list_follow_ups(status=trace_rules.WAITING):
        return 0
    return reconcile(deps.live.get())


async def pickup_loop(interval: Optional[float] = None) -> None:
    """Run `find_pickups` every `interval` seconds (`PICKUP_INTERVAL_SECONDS` when None), in a worker thread,
    until cancelled. It is the only automatic writer of follow-ups, so no read records a pickup."""
    while True:
        await asyncio.sleep(PICKUP_INTERVAL_SECONDS if interval is None else interval)
        try:
            await asyncio.to_thread(find_pickups)
        except Exception as err:
            # A bad pass must not end the loop; the next tick tries again.
            log_event(
                logger, logging.ERROR, "follow_up.pickup_failed", "Looking for follow-up pickups failed",
                error_type=type(err).__name__, exc_info=True,
            )
