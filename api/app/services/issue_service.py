"""What a flagged issue can become: a drafted prompt, a new session, or an issue written in a repo.

Every function here is for this PC only: the routes check locality. The folder always comes from the
server's own start targets, never from the request."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Optional

from app.core.log_context import log_event
from app.core.terminal_host import DEFAULT_COLS, DEFAULT_ROWS
from app.domain import issue_draft
from app.domain.new_worktree import NewWorktree
from app.infra.repo_cli import RepoCli
from app.repositories import claude_transcripts, session_log_store as store
from app.services import session_log_service, terminal_service, terminal_target_service
from app.services.errors import Conflict, InvalidInput, NotFound

logger = logging.getLogger(__name__)

cli = RepoCli()


def _context(session_id: Optional[str]) -> Optional[issue_draft.FlagContext]:
    if session_id is None:
        return None
    transcript = next(iter(claude_transcripts.load_transcripts([session_id])), None)
    if transcript is None:
        raise NotFound(f"Unknown session {session_id}")
    return issue_draft.FlagContext(
        title=transcript.title, project=transcript.project, branch=transcript.git_branch, why=transcript.first_prompt
    )


def draft(note: str, session_id: Optional[str], now: Optional[datetime] = None) -> dict[str, str]:
    """The title, session prompt and issue body drafted from `note` and the session it was found in."""
    if not note.strip():
        raise InvalidInput("Write what you noticed first")
    drafted = issue_draft.build(note, _context(session_id), now or datetime.now(timezone.utc).astimezone())
    return {"title": drafted.title, "prompt": drafted.prompt, "issue_body": drafted.issue_body}


def _issue(issue_id: int) -> dict[str, Any]:
    issue = store.get_issue(issue_id)
    if issue is None:
        raise NotFound(f"Unknown issue {issue_id}")
    return issue


def _folder_of(target_id: str) -> tuple[str, str]:
    target = terminal_target_service.resolve_target(target_id)
    if target is None:
        raise NotFound("no such start target")
    return target.path, target.label


def write_issue(issue_id: int, target_id: str, title: str, body: str) -> dict[str, Any]:
    """Create the issue in the repo of `target_id` with the GitHub CLI and remember its link."""
    issue = _issue(issue_id)
    if issue["status"] == "written" or issue["issue_url"]:
        raise Conflict("This issue was already written to a repo")
    if not title.strip():
        raise InvalidInput("An issue needs a title")
    folder, label = _folder_of(target_id)
    url = cli.create_issue(folder, title.strip(), body.strip())
    if url is None:
        raise Conflict("The issue could not be created. Check that the GitHub CLI is installed and signed in.")
    log_event(logger, logging.INFO, "issue.written", "A flagged issue was written to a repo", issue=issue_id)
    return session_log_service.update_issue(issue_id, "written", url, label)


async def start_session(
    issue_id: int, target_id: str, prompt: str, new_worktree: Optional[NewWorktree],
    cols: int = DEFAULT_COLS, rows: int = DEFAULT_ROWS,
) -> dict[str, Any]:
    """Start a new session seeded with `prompt` and mark the issue as started. Returns the portal session
    row and the issue."""
    _issue(issue_id)
    if not prompt.strip():
        raise InvalidInput("The prompt is empty")
    _, label = _folder_of(target_id)
    session = await terminal_service.start_seeded(
        target_id, prompt.strip(), terminal_service.LOCAL_BOUND, cols, rows, new_worktree
    )
    store.add_portal_start(issue_id, session["id"])
    issue = session_log_service.update_issue(issue_id, "started", None, label)
    log_event(logger, logging.INFO, "issue.session_started", "A session was started for a flagged issue", issue=issue_id)
    return {"session": session, "issue": issue}


async def link_started_sessions() -> None:
    """Link each session started for an issue once the host knows its Claude session id."""
    pending = store.portal_starts()
    if not pending:
        return
    by_portal = {s["id"]: s.get("claude_session_id") for s in await terminal_service.sessions_if_host_running()}
    stamp = datetime.now(timezone.utc).isoformat()
    for issue_id, portal_id in pending:
        claude_id = by_portal.get(portal_id)
        if claude_id:
            store.link_session(issue_id, claude_id, "working", stamp)
            store.clear_portal_start(issue_id, portal_id)
