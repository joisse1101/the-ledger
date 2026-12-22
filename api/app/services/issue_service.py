"""What a flagged issue can become: a drafted prompt or an issue written in a repo.

Every function here is for this PC only: the routes check locality. The folder always comes from the
server's own repo targets, never from the request."""

from __future__ import annotations

import logging
from dataclasses import replace
from datetime import datetime, timezone
from typing import Any, Optional

from app.core.log_context import log_event
from app.domain import issue_draft
from app.domain.transcript_messages import excerpt_of
from app.infra.repo_cli import RepoCli
from app.repositories import claude_transcripts, session_log_store as store
from app.services import message_service, session_log_service, repo_target_service
from app.services.errors import Conflict, InvalidInput, NotFound

logger = logging.getLogger(__name__)

cli = RepoCli()


def _parsed_time(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone()
    except ValueError:
        return None


def _context(session_id: Optional[str], message_index: Optional[int] = None) -> Optional[issue_draft.FlagContext]:
    if session_id is None:
        return None
    transcript = next(iter(claude_transcripts.load_transcripts([session_id])), None)
    if transcript is None:
        raise NotFound(f"Unknown session {session_id}")
    context = issue_draft.FlagContext(
        title=transcript.title, project=transcript.project, branch=transcript.git_branch, why=transcript.first_prompt
    )
    if message_index is None:
        return context
    found = message_service.find_anchored(session_id, message_index)
    if found is None or found.message.kind == "tool_use":
        raise NotFound(f"Unknown message {message_index}")
    return replace(
        context, message_role=found.message.role, message_at=_parsed_time(found.message.timestamp),
        message_excerpt=excerpt_of(found.message.text),
    )


def draft(
    note: str, session_id: Optional[str], now: Optional[datetime] = None, message_index: Optional[int] = None
) -> dict[str, str]:
    """The title, session prompt and issue body drafted from `note`, the session it was found in and,
    when given, the message in that session."""
    if not note.strip():
        raise InvalidInput("Write what you noticed first")
    if message_index is not None and session_id is None:
        raise InvalidInput("A message belongs to a session")
    drafted = issue_draft.build(
        note, _context(session_id, message_index), now or datetime.now(timezone.utc).astimezone()
    )
    return {"title": drafted.title, "prompt": drafted.prompt, "issue_body": drafted.issue_body}


def _issue(issue_id: int) -> dict[str, Any]:
    issue = store.get_issue(issue_id)
    if issue is None:
        raise NotFound(f"Unknown issue {issue_id}")
    return issue


def _folder_of(target_id: str) -> tuple[str, str]:
    target = repo_target_service.resolve_target(target_id)
    if target is None:
        raise NotFound("no such repo target")
    return target.path, target.label


def create_in_repo(target_id: str, title: str, body: str) -> tuple[str, str]:
    """Create an issue in the repo of `target_id` with the GitHub CLI; returns its URL and the repo's label.
    Saves nothing: the caller records the issue only when this succeeds."""
    if not title.strip():
        raise InvalidInput("An issue needs a title")
    folder, label = _folder_of(target_id)
    url = cli.create_issue(folder, title.strip(), body.strip())
    if url is None:
        raise Conflict("The issue could not be created. Check that the GitHub CLI is installed and signed in.")
    return url, label


def write_issue(issue_id: int, target_id: str, title: str, body: str) -> dict[str, Any]:
    """Create the issue in the repo of `target_id` with the GitHub CLI and remember its link."""
    issue = _issue(issue_id)
    if issue["status"] == "written" or issue["issue_url"]:
        raise Conflict("This issue was already written to a repo")
    url, label = create_in_repo(target_id, title, body)
    log_event(logger, logging.INFO, "issue.written", "A flagged issue was written to a repo", issue=issue_id)
    return session_log_service.update_issue(issue_id, "written", url, label)
