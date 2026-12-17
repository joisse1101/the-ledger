"""The Ledger's own checkpoints: an hourly summary of each session's new transcript lines, written by a
headless Haiku run, plus the note a session adds to itself.

A summary covers the lines after the `through_line` of the session's latest good checkpoint. A failed run
saves a failed checkpoint (no position), so the same lines are tried again. Everything that starts
`claude` goes through `cli`, which tests replace.
"""

from __future__ import annotations

import logging
import threading
from datetime import datetime, timezone
from typing import Any, Optional

from app import deps
from app.core.log_context import log_event
from app.domain import transcript_messages
from app.infra.claude_cli import ClaudeCli, ClaudeRunFailed
from app.repositories import claude_transcripts, session_log_store as store
from app.services import session_log_service
from app.services.errors import Conflict, Forbidden, InvalidInput, NotFound

logger = logging.getLogger(__name__)

cli = ClaudeCli()

RECENT_HOURS = 24
MAX_SESSIONS_PER_RUN = 10
MAX_PROMPT_CHARS = 30_000
MAX_MESSAGE_CHARS = 2_000
MAX_SUMMARY_CHARS = 1_200
NOTE_LIMIT = 2_000

_INSTRUCTIONS = (
    "You write a short progress checkpoint for a coding session. Reply with plain text only, at most 4 "
    "sentences, covering what is done, what is happening now and what is next. No headings, no lists, "
    "no preamble."
)

# A run and a Retry must not summarise the same lines twice at once.
_lock = threading.Lock()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _cursor(checkpoints: list[dict[str, Any]]) -> tuple[int, str]:
    """(line to continue from, previous summary) from a session's checkpoints, newest first."""
    for row in checkpoints:
        if row["state"] == "ok" and row["source"] == "ledger" and row["through_line"] is not None:
            return row["through_line"], row["summary"]
    return 0, ""


def new_text(path, cursor: int) -> tuple[str, int]:
    """The user and assistant text after line `cursor`, as `Role: text` paragraphs, and the file's line count."""
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return "", cursor
    parts = []
    for message in transcript_messages.parse_messages(lines[cursor:]):
        text = (message.text or "").strip()
        if text:
            parts.append(f"{message.role.capitalize()}: {text[:MAX_MESSAGE_CHARS]}")
    return "\n\n".join(parts), len(lines)


def _prompt(previous: str, text: str) -> str:
    kept = text[-MAX_PROMPT_CHARS:]
    before = f"Previous checkpoint:\n{previous}\n\n" if previous else ""
    return f"{_INSTRUCTIONS}\n\n{before}New transcript lines:\n{kept}\n"


def _record_failure(session_id: str, checkpoints: list[dict[str, Any]], reason: str) -> dict[str, Any]:
    latest = checkpoints[0] if checkpoints else None
    if latest is not None and latest["state"] == "failed" and latest["error"] == reason:
        return latest  # the same failure again adds no row
    return session_log_service.add_checkpoint(session_id, state="failed", error=reason)


def _summarise(session_id: str, path) -> Optional[dict[str, Any]]:
    """One session's checkpoint (ok or failed), or None when it has no new text. Caller holds `_lock`."""
    checkpoints = store.list_checkpoints(session_id)
    cursor, previous = _cursor(checkpoints)
    text, total = new_text(path, cursor)
    if not text:
        return None
    try:
        answer = cli.ask(_prompt(previous, text))
    except ClaudeRunFailed as err:
        log_event(logger, logging.WARNING, "checkpoint.failed", "A checkpoint could not be written")
        return _record_failure(session_id, checkpoints, str(err))
    return session_log_service.add_checkpoint(
        session_id, summary=answer[:MAX_SUMMARY_CHARS], source="ledger", state="ok", through_line=total
    )


def _path_of(session_id: str):
    transcript = next(iter(claude_transcripts.load_transcripts([session_id])), None)
    if transcript is None:
        raise NotFound(f"Unknown session {session_id}")
    return transcript.path


def retry(session_id: str) -> dict[str, Any]:
    """Summarise one session now. Conflict when it has no new text."""
    path = _path_of(session_id)
    with _lock:
        checkpoint = _summarise(session_id, path)
    if checkpoint is None:
        raise Conflict("Nothing new to summarise")
    return checkpoint


def run_due(now: Optional[datetime] = None) -> list[dict[str, Any]]:
    """Summarise every recent session that has new text, newest first, at most `MAX_SESSIONS_PER_RUN`."""
    cutoff = (now or _now()).timestamp() - RECENT_HOURS * 3600
    recent = [
        t for t in claude_transcripts.load_transcripts()
        if t.updated_at is not None and t.updated_at.timestamp() >= cutoff
    ]
    recent.sort(key=lambda t: t.updated_at.timestamp(), reverse=True)
    written: list[dict[str, Any]] = []
    with _lock:
        for transcript in recent:
            if len(written) >= MAX_SESSIONS_PER_RUN:
                break
            checkpoint = _summarise(transcript.session_id, transcript.path)
            if checkpoint is not None:
                written.append(checkpoint)
    log_event(logger, logging.INFO, "checkpoint.run", "Checkpoint run finished", written=len(written))
    return written


def log_session_note(
    session_id: str, note: str, local: bool, claimed_session: Optional[str] = None
) -> dict[str, Any]:
    """A session's own note as a checkpoint. Only a local caller, only a live session, and only the
    session the caller's `X-Ledger-Session` header names (when it sends one)."""
    if not local:
        raise Forbidden("Only a session on this machine can log a checkpoint")
    if claimed_session and claimed_session != session_id:
        raise Forbidden("A session can only log a checkpoint for itself")
    if not deps.live.is_live_now(session_id):
        raise InvalidInput("That session is not running now")
    text = note.strip()
    if not text:
        raise InvalidInput("A note needs text")
    if len(text) > NOTE_LIMIT:
        raise InvalidInput(f"A note can be at most {NOTE_LIMIT} characters")
    return session_log_service.add_checkpoint(session_id, summary=text, source="session", state="ok")
