"""Message flags: read a session's messages with their flags, and flag a message.

Every write here is for this PC only: the routes check locality. The text a flag keeps is read from the
transcript by the server, never taken from the request."""

from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from typing import Any, Optional, Sequence

from app.domain import follow_up_trace
from app.domain.transcript_messages import AnchoredMessage, excerpt_of
from app.repositories import message_flag_store as flags, session_log_store as store
from app.services import follow_up_service, issue_service, linked_issue_service, message_service
from app.services.errors import Conflict, InvalidInput, NotFound

DEFAULT_PAGE = 100
MAX_PAGE = 200
_FLAGGABLE_KINDS = ("text", "tool_result")


def _stamp() -> str:
    return datetime.now(timezone.utc).isoformat()


def _flag_view(
    flag: dict[str, Any], follow_up: dict[str, Any], issues: list[dict[str, Any]]
) -> dict[str, Any]:
    return {
        "id": flag["id"], "session_id": flag["session_id"], "message_index": flag["message_index"],
        "flagged_at": flag["created_at"],
        # A flag of an older issue with several flags keeps a note of its own; any other note is the follow-up's.
        "note": flag["note"] or follow_up["note"],
        "follow_up_id": follow_up["id"], "follow_up_title": follow_up["title"],
        "follow_up_kind": follow_up["kind"], "follow_up_status": follow_up["status"],
        "issues": issues,
    }


def _view_all(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    follow_ups = {
        follow_up_id: store.get_follow_up(follow_up_id) for follow_up_id in {row["follow_up_id"] for row in rows}
    }
    issues = follow_up_service.issues_of(list(follow_ups))
    return [_flag_view(row, follow_ups[row["follow_up_id"]], issues[row["follow_up_id"]]) for row in rows]


def _matches(flag: dict[str, Any], found: AnchoredMessage) -> bool:
    """Whether `flag` is the flag of `found`: by anchor when the flag has one, else by index and excerpt."""
    if flag["entry_uuid"] is not None:
        return flag["entry_uuid"] == found.message.uuid and flag["block_position"] == found.block_position
    return flag["message_index"] == found.index and (found.message.text or "").startswith(flag["excerpt"])


def resolve(flag: dict[str, Any]) -> Optional[AnchoredMessage]:
    """The message a stored flag points at now: by entry uuid and block position first, then by index when
    the text there still starts with the saved excerpt. None when neither finds it."""
    by_index: Optional[AnchoredMessage] = None
    for found in message_service.scan_anchored(flag["session_id"]):
        if flag["entry_uuid"] is not None and _matches(flag, found):
            return found
        if found.index == flag["message_index"]:
            by_index = found
    if by_index is not None and (by_index.message.text or "").startswith(flag["excerpt"]):
        return by_index
    return None


def list_messages(session_id: str, offset: int, limit: int) -> dict[str, Any]:
    """A page of the session's text and tool-result messages, each with its flag or None.

    `offset` and `limit` count every message including tool calls, so an index is the same whichever page
    it is read in; `next_offset` is where the next page starts."""
    limit = max(1, min(limit, MAX_PAGE))
    page = message_service.read_anchored(session_id, offset, limit)
    rows = flags.list_flags(session_id)
    views = {row["id"]: view for row, view in zip(rows, _view_all(rows))}
    items = []
    for found in page.messages:
        if found.message.kind not in _FLAGGABLE_KINDS:
            continue
        flag = next((row for row in rows if _matches(row, found)), None)
        items.append({
            "index": found.index, "entry_uuid": found.message.uuid, "block_position": found.block_position,
            "role": found.message.role, "kind": found.message.kind, "time": found.message.timestamp,
            "text": found.message.text, "truncated": found.message.truncated,
            "flag": views[flag["id"]] if flag is not None else None,
        })
    return {
        "messages": items, "offset": offset, "next_offset": offset + len(page.messages), "has_more": page.has_more,
        "flagged_total": len(rows),
    }


def flaggable(session_id: str, index: int) -> AnchoredMessage:
    found = message_service.find_anchored(session_id, index)
    if found is None:
        raise NotFound(f"Unknown message {index}")
    if found.message.kind not in _FLAGGABLE_KINDS:
        raise InvalidInput("Only a message of text or a tool result can be flagged")
    return found


def already_flagged(session_id: str, found: AnchoredMessage) -> bool:
    if found.message.uuid is not None and flags.get_by_anchor(session_id, found.message.uuid, found.block_position):
        return True
    return flags.get_by_index(session_id, found.index) is not None


def new_flag_of(session_id: str, found: AnchoredMessage) -> flags.NewMessageFlag:
    return flags.NewMessageFlag(
        session_id=session_id, entry_uuid=found.message.uuid, block_position=found.block_position,
        message_index=found.index, role=found.message.role, kind=found.message.kind,
        message_at=found.message.timestamp, excerpt=excerpt_of(found.message.text),
    )


def flag_message(
    session_id: str, index: int, kind: str, note: str = "", github_issue: Optional[dict[str, str]] = None,
    issue_links: Sequence[str] = (),
) -> dict[str, Any]:
    """Flag message `index` of the session as Fix later or Bookmark. With `github_issue` (`target_id`, `title`,
    `body`; a Fix later only) the GitHub issue is asked for once the flag and its follow-up are saved. The issues
    of `issue_links` are saved with them.

    Returns `{"flag", "follow_up", "github"}`."""
    if kind not in follow_up_service.FLAG_KINDS:
        raise InvalidInput(f"kind must be one of {', '.join(follow_up_service.FLAG_KINDS)}")
    issue_service.require_issue_allowed(kind, github_issue)
    issues = linked_issue_service.refs_for_flag(issue_links)
    found = flaggable(session_id, index)
    if already_flagged(session_id, found):
        raise Conflict("This message is already flagged")
    new_flag = new_flag_of(session_id, found)
    note = note.strip()
    session_title, project = follow_up_service.session_facts_for_flag(session_id)
    title = issue_service.title_of(github_issue) or follow_up_trace.title_from(note, new_flag.excerpt, session_title)
    new_follow_up = store.NewFollowUp(kind, title, note=note, project=project, issues=issues)
    try:
        follow_up, saved = flags.create_flag(new_flag, new_follow_up, _stamp(), session_title)
    except sqlite3.IntegrityError as err:
        raise Conflict("This message is already flagged") from err
    github = issue_service.ask_github(follow_up["id"], github_issue)
    return {
        "flag": _view_all([saved])[0], "follow_up": follow_up_service.get_follow_up(follow_up["id"]),
        "github": github,
    }
