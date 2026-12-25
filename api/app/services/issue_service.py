"""What a flagged point can become: a drafted prompt or a GitHub issue written in a repo.

Every function here is for this PC only: the routes check locality. The folder always comes from the
server's own repo targets, never from the request."""

from __future__ import annotations

import logging
import sqlite3
from dataclasses import replace
from datetime import datetime, timezone
from typing import Any, Optional, Sequence

from app.core.linked_issue import from_created_url
from app.core.log_context import log_event
from app.domain import follow_up_trace, issue_draft, session_naming
from app.domain.transcript_messages import excerpt_of
from app.infra.repo_cli import RepoCli
from app.repositories import claude_transcripts, linked_issue_store, session_log_store as store
from app.services import (
    checkpoint_service, follow_up_service, linked_issue_service, message_service, repo_target_service,
)
from app.services.errors import Conflict, InvalidInput, NotFound, ServiceError

logger = logging.getLogger(__name__)

cli = RepoCli()

GITHUB_FAILED = "The GitHub issue could not be created."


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
    note: str, session_id: Optional[str], now: Optional[datetime] = None, message_index: Optional[int] = None,
    checkpoint_id: Optional[int] = None, started: bool = False,
) -> dict[str, str]:
    """The title, session prompt and issue body drafted from `note`, the session it was found in and, when
    given, the point in that session (a message, a checkpoint or the Started row). With a session the note may be
    empty: the flagged text, else the session's title, stands in for it."""
    points = (message_index is not None) + (checkpoint_id is not None) + started
    if points > 1:
        raise InvalidInput("Name one point only")
    if points and session_id is None:
        raise InvalidInput("A point belongs to a session")
    if not note.strip() and session_id is None:
        raise InvalidInput("Write what you noticed first")
    context = _context(session_id, message_index)
    flagged_text = context.message_excerpt if context else ""
    if checkpoint_id is not None or started:
        _, row_text = checkpoint_service.read_row(session_id, checkpoint_id)
        flagged_text = excerpt_of(row_text)
    if not note.strip():
        transcript = next(iter(claude_transcripts.load_transcripts([session_id])), None)
        note = flagged_text if flagged_text.strip() else session_naming.title_of(transcript, session_id)
    drafted = issue_draft.build(note, context, now or datetime.now(timezone.utc).astimezone())
    return {"title": drafted.title, "prompt": drafted.prompt, "issue_body": drafted.issue_body}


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


def _link_lost(follow_up_id: int, url: str, error_type: str) -> Conflict:
    log_event(logger, logging.WARNING, "follow_up.issue_link_lost", "A GitHub issue was created but not saved",
              follow_up=follow_up_id, error_type=error_type)
    return Conflict(f"The GitHub issue was created but its link could not be saved: {url}")


def _create_and_link(follow_up_id: int, target_id: str, title: str, body: str) -> str:
    """Create a GitHub issue for a follow-up in the repo of `target_id` and add it to its linked issues; returns
    its link."""
    follow_up_service.require(follow_up_id)
    url, _ = create_in_repo(target_id, title, body)
    ref = from_created_url(url)
    if ref is None:
        raise _link_lost(follow_up_id, url, "UnreadableLink")
    try:
        linked_issue_store.add(follow_up_id, ref, datetime.now(timezone.utc).isoformat())
    except sqlite3.Error as err:
        raise _link_lost(follow_up_id, url, type(err).__name__) from err
    log_event(logger, logging.INFO, "follow_up.issue_written", "A follow-up was written to a repo",
              follow_up=follow_up_id)
    return url


def write_issue(follow_up_id: int, target_id: str, title: str, body: str) -> dict[str, Any]:
    """Create a GitHub issue for a follow-up in the repo of `target_id`. Returns `{"follow_up", "url"}`: the
    link is named apart, because the follow-up may hold other issues."""
    url = _create_and_link(follow_up_id, target_id, title, body)
    return {"follow_up": follow_up_service.get_follow_up(follow_up_id), "url": url}


# ---- A GitHub issue asked for together with a flag. The flag is saved first, so it is never lost. ----


def require_issue_allowed(kind: str, github_issue: Optional[dict[str, str]]) -> None:
    """InvalidInput when an issue is asked for a flag that is not a Fix later. Called before anything is saved."""
    if github_issue is not None and kind != follow_up_trace.FIX_LATER:
        raise InvalidInput("Only a Fix later can have a GitHub issue")


def title_of(github_issue: Optional[dict[str, str]]) -> str:
    """The issue's title, which the follow-up takes too; "" when no issue is asked for."""
    return "" if github_issue is None else github_issue["title"].strip()


def ask_github(follow_up_id: int, github_issue: Optional[dict[str, str]]) -> Optional[dict[str, str]]:
    """Create the issue of a follow-up that was just saved: None when none was asked for, else `{"url"}` or
    `{"error"}`. Never raises for a refusal, so the saved follow-up is always answered."""
    if github_issue is None:
        return None
    try:
        return {"url": _create_and_link(
            follow_up_id, github_issue["target_id"], github_issue["title"], github_issue["body"]
        )}
    except ServiceError as err:
        return {"error": str(err)}
    except (sqlite3.Error, OSError) as err:
        log_event(logger, logging.WARNING, "follow_up.issue_failed", "A GitHub issue could not be created",
                  follow_up=follow_up_id, error_type=type(err).__name__)
        return {"error": GITHUB_FAILED}


def flag_session(
    session_id: str, kind: str, note: str = "", title: str = "", github_issue: Optional[dict[str, str]] = None,
    issue_links: Sequence[str] = (),
) -> dict[str, Any]:
    """Flag a session itself, linked to the issues of `issue_links`, and then ask for its GitHub issue. Returns
    `{"follow_up", "action_id", "github"}`."""
    require_issue_allowed(kind, github_issue)
    issues = linked_issue_service.refs_for_flag(issue_links)
    saved = follow_up_service.flag_session(session_id, kind, note, title or title_of(github_issue), issues)
    follow_up_id = saved["follow_up"]["id"]
    github = ask_github(follow_up_id, github_issue)
    if github is not None:
        saved["follow_up"] = follow_up_service.get_follow_up(follow_up_id)
    return {**saved, "github": github}
