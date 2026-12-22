"""Message flags: read a session's messages with their flags, flag a message, tag a flag to an issue.

Every write here is for this PC only: the routes check locality. The text a flag keeps is read from the
transcript by the server, never taken from the request."""

from __future__ import annotations

import logging
import sqlite3
from datetime import datetime, timezone
from typing import Any, Optional

from app.core.log_context import log_event
from app.domain.transcript_messages import AnchoredMessage, excerpt_of
from app.repositories import message_flag_store as flags, session_log_store as store
from app.services import issue_service, message_service, session_log_service
from app.services.errors import Conflict, InvalidInput, NotFound

logger = logging.getLogger(__name__)

DEFAULT_PAGE = 100
MAX_PAGE = 200
_FLAGGABLE_KINDS = ("text", "tool_result")


def _stamp() -> str:
    return datetime.now(timezone.utc).isoformat()


def _flag_view(flag: dict[str, Any], issue: Optional[dict[str, Any]]) -> dict[str, Any]:
    return {
        "id": flag["id"], "session_id": flag["session_id"], "message_index": flag["message_index"],
        "issue_id": flag["issue_id"], "issue_title": issue["title"] if issue else None, "note": flag["note"],
        "evidence_note": flag["evidence_note"], "flagged_at": flag["created_at"],
        "issue_status": issue["status"] if issue else None, "issue_repo": issue["repo"] if issue else None,
    }


def _view_all(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    issues = {}
    for issue_id in {row["issue_id"] for row in rows if row["issue_id"] is not None}:
        issues[issue_id] = store.get_issue(issue_id)
    return [_flag_view(row, issues.get(row["issue_id"])) for row in rows]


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


def _flaggable(session_id: str, index: int) -> AnchoredMessage:
    found = message_service.find_anchored(session_id, index)
    if found is None:
        raise NotFound(f"Unknown message {index}")
    if found.message.kind not in _FLAGGABLE_KINDS:
        raise InvalidInput("Only a message of text or a tool result can be flagged")
    return found


def _already_flagged(session_id: str, found: AnchoredMessage) -> bool:
    if found.message.uuid is not None and flags.get_by_anchor(session_id, found.message.uuid, found.block_position):
        return True
    return flags.get_by_index(session_id, found.index) is not None


def _new_flag(session_id: str, found: AnchoredMessage, note: str) -> flags.NewMessageFlag:
    return flags.NewMessageFlag(
        session_id=session_id, entry_uuid=found.message.uuid, block_position=found.block_position,
        message_index=found.index, role=found.message.role, kind=found.message.kind,
        message_at=found.message.timestamp, excerpt=excerpt_of(found.message.text), note=note.strip(),
    )


def flag_message(
    session_id: str, index: int, ending: str, note: str = "", target_id: str = "", title: str = "", body: str = "",
) -> dict[str, Any]:
    """Flag message `index` of the session. `issue` creates the repo issue first and saves the issue, its
    link and the flag together only when that worked; `bookmark` and `prompt` save only the flag."""
    found = _flaggable(session_id, index)
    if _already_flagged(session_id, found):
        raise Conflict("This message is already flagged")
    new_flag = _new_flag(session_id, found, note)
    created = _stamp()
    if ending != "issue":
        saved = flags.create_flag(new_flag, created)
        return {"flag": _view_all([saved])[0], "issue": None}
    url, label = issue_service.create_in_repo(target_id, title, body)
    issue = flags.NewIssue(title=title.strip(), description=body.strip(), repo=label, issue_url=url)
    try:
        issue_row, saved = flags.create_issue_with_flag(issue, new_flag, created)
    except sqlite3.IntegrityError as err:
        log_event(logger, logging.WARNING, "message_flag.save_failed", "The repo issue was created but not saved")
        raise Conflict("The issue was created but could not be saved. This message may already be flagged.") from err
    log_event(logger, logging.INFO, "message_flag.issue_written", "A message was flagged and written as an issue",
              issue=issue_row["id"], flag=saved["id"])
    return {"flag": _view_all([saved])[0], "issue": session_log_service.get_issue(issue_row["id"])}


def _require_flag(flag_id: int) -> dict[str, Any]:
    flag = flags.get_flag(flag_id)
    if flag is None:
        raise NotFound(f"Unknown flag {flag_id}")
    return flag


def remove_flag(flag_id: int) -> None:
    """Remove a flag. Its issue, if any, stays."""
    _require_flag(flag_id)
    flags.delete_flag(flag_id)


def tag_to_issue(flag_id: int, issue_id: int, evidence_note: Optional[str]) -> dict[str, Any]:
    """Make the flag evidence for an existing issue (a Resolved one too), or move it to another issue.
    The evidence note starts as the flag's own note when none is given."""
    flag = _require_flag(flag_id)
    if store.get_issue(issue_id) is None:
        raise NotFound(f"Unknown issue {issue_id}")
    note = flag["note"] if evidence_note is None else evidence_note.strip()
    saved = flags.set_issue(flag_id, issue_id, note, _stamp())
    return _view_all([saved])[0]


def untag(flag_id: int) -> dict[str, Any]:
    """Take the flag out of its issue; the flag stays."""
    _require_flag(flag_id)
    return _view_all([flags.clear_issue(flag_id, _stamp())])[0]
