"""One session: look it up, delete it, open its repo."""

from __future__ import annotations

import logging
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Optional
from urllib.parse import quote

from app import deps, refresh
from app.core.log_context import log_event
from app.domain import lineage as lineage_domain
from app.domain.context import detail, models, tail
from app.infra.no_window import NO_WINDOW
from app.repositories import claude_transcripts, session_log_store
from app.repositories.db import queries
from app.services.errors import Conflict, NotFound, OperationFailed

logger = logging.getLogger(__name__)

# Invoked, unmodified, by POST /api/sessions/{id}/open-repo - this repo's own copy, not any
# installed-under-%USERPROFILE% one, so opening a repo window needs no separate install step.
OPEN_REPO_SCRIPT = deps.REPO_ROOT / "hooks" / "scripts" / "Open-ClaudeRepoWindow.ps1"


@dataclass(frozen=True)
class SessionView:
    session_id: str
    live: bool
    transcript: Optional[claude_transcripts.ClaudeTranscript]
    live_item: Optional[dict]
    detail: Optional[models.SessionDetail]
    lineage: lineage_domain.Lineage
    live_ids: set[str]


@dataclass(frozen=True)
class SessionHelpers:
    """A session's subagents (a tree) and child sessions, read from SQLite only."""

    session_id: str
    subagents: list[lineage_domain.SubagentNode]
    children: list[claude_transcripts.ClaudeTranscript]
    lineage: lineage_domain.Lineage
    live_ids: set[str]


def _load_lineage() -> lineage_domain.Lineage:
    return lineage_domain.Lineage(claude_transcripts.load_transcripts(), claude_transcripts.load_subagents())


def _find_transcript(session_id: str) -> Optional[claude_transcripts.ClaudeTranscript]:
    return next(iter(claude_transcripts.load_transcripts([session_id])), None)


def get_session(session_id: str) -> SessionView:
    # The working directory is only ever taken from the registry or the snapshot,
    # never from the request, so a client can't point the transcript lookup elsewhere.
    transcript = _find_transcript(session_id)
    live_ids = deps.live.live_ids()
    live_item = next((s for s in deps.live.get() if s["session_id"] == session_id), None)
    cwd = deps.live.cwd_for(session_id) or (transcript.cwd if transcript else None)
    if cwd is None:
        raise NotFound("unknown session")
    return SessionView(
        session_id=session_id,
        live=session_id in live_ids,
        transcript=transcript,
        live_item=live_item,
        detail=detail.load_detail(session_id, cwd),
        lineage=_load_lineage(),
        live_ids=live_ids,
    )


def get_helpers(session_id: str) -> SessionHelpers:
    """The subagents and child sessions of a recorded session. Raises NotFound for any other id."""
    lineage = _load_lineage()
    if _find_transcript(session_id) is None:
        raise NotFound("unknown session")
    return SessionHelpers(
        session_id=session_id,
        subagents=lineage_domain.subagent_tree(lineage.subagents(session_id)),
        children=lineage.children(session_id),
        lineage=lineage,
        live_ids=deps.live.live_ids(),
    )


def transcript_file(session_id: str) -> Optional[Path]:
    """The path of the session's transcript file, from the app's own record of it, or None when the
    session is known but has no file. Raises NotFound for a session the app has no record of."""
    transcript = _find_transcript(session_id)
    if transcript is not None:
        return transcript.path
    cwd = deps.live.cwd_for(session_id)
    if cwd is None:
        raise NotFound("unknown session")
    return tail.transcript_path(session_id, cwd)


def delete_session(session_id: str) -> None:
    # Liveness comes from a fresh registry read: the 1s cached list could still say
    # "not live" for a session that started a moment ago.
    if deps.live.is_live_now(session_id):
        raise Conflict("session is live and cannot be deleted")
    with refresh.lock:  # a concurrent rescan could otherwise re-add the row
        if queries.transcript_path_for_session(session_id) is None:
            raise NotFound("unknown session")
        if not claude_transcripts.delete_transcript(session_id):
            raise OperationFailed("could not delete the transcript file")
        session_log_store.purge_session(session_id)  # its checkpoints, handovers and issue links go too
    log_event(logger, logging.INFO, "session.delete", "A session's transcript was deleted", session=session_id, result="ok")


def open_repo(session_id: str) -> None:
    # The registry's own cwd, never a request parameter - the same rule get_session follows.
    cwd = deps.live.cwd_for(session_id)
    if cwd is None:
        raise NotFound("unknown or not-live session")
    uri = f"claudecode://open?path={quote(cwd, safe='')}"
    subprocess.run(
        ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(OPEN_REPO_SCRIPT), uri],
        check=False,
        creationflags=NO_WINDOW,
    )
    log_event(logger, logging.INFO, "session.open_repo", "A session's repo window was opened", session=session_id, result="ok")
