"""The Ledger's own checkpoints: a summary of a session's new transcript lines, written by a headless
Haiku run only when the user asks, plus the note a session adds to itself.

A summary covers the lines after the `through_line` of the session's latest good checkpoint. A failed run
saves a failed checkpoint (no position), so the same lines are tried again. Everything that starts
`claude` goes through `cli`, which tests replace.
"""

from __future__ import annotations

import logging
import math
import threading
from typing import Any, Optional

from app import deps
from app.core.log_context import log_event
from app.domain import transcript_messages
from app.infra.claude_cli import ClaudeCli, ClaudeRunFailed
from app.repositories import claude_transcripts, session_log_store as store
from app.services import session_log_service
from app.services.errors import Conflict, EstimateFailed, Forbidden, InvalidInput, NotFound

logger = logging.getLogger(__name__)

cli = ClaudeCli()

MODEL = "haiku"
MAX_SESSIONS_PER_RUN = 10
MAX_PROMPT_CHARS = 30_000
MAX_MESSAGE_CHARS = 2_000
MAX_SUMMARY_CHARS = 1_200
NOTE_LIMIT = 2_000
CHARS_PER_TOKEN = 4
REPLY_CAP_TOKENS = MAX_SUMMARY_CHARS // CHARS_PER_TOKEN  # 300

_INSTRUCTIONS = (
    "You write a short progress checkpoint for a coding session. Reply with plain text only, at most 4 "
    "sentences, covering what is done, what is happening now and what is next. No headings, no lists, "
    "no preamble. Keep the whole reply under about 300 tokens (1,200 characters)."
)

# Two runs must not summarise the same lines twice at once.
_lock = threading.Lock()


def _cursor(checkpoints: list[dict[str, Any]]) -> tuple[int, str]:
    """(line to continue from, previous summary) from a session's checkpoints, newest first."""
    for row in checkpoints:
        if row["state"] == "ok" and row["source"] == "ledger" and row["through_line"] is not None:
            return row["through_line"], row["summary"]
    return 0, ""


def new_text(path, cursor: int, strict: bool = False) -> tuple[str, int]:
    """The user and assistant text after line `cursor`, as `Role: text` paragraphs, and the file's line count.
    An unreadable file gives no text, or raises OSError when `strict`."""
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        if strict:
            raise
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


def tokens_for(prompt: str) -> int:
    """About how many tokens a prompt is: its length in characters divided by 4, rounded up."""
    return math.ceil(len(prompt) / CHARS_PER_TOKEN)


def build_prompt(session_id: str, path, strict: bool = False) -> tuple[Optional[str], int, list[dict[str, Any]]]:
    """The one prompt builder, shared by `plan` and the run: `(prompt, lines_covered, checkpoints)`.
    The prompt is None when the session has no new text."""
    checkpoints = store.list_checkpoints(session_id)
    cursor, previous = _cursor(checkpoints)
    text, total = new_text(path, cursor, strict)
    if not text:
        return None, total, checkpoints
    return _prompt(previous, text), total, checkpoints


def _summarise(session_id: str, path) -> Optional[dict[str, Any]]:
    """One session's checkpoint (ok or failed), or None when it has no new text. Caller holds `_lock`."""
    prompt, total, checkpoints = build_prompt(session_id, path)
    if prompt is None:
        return None
    try:
        answer = cli.ask(prompt, model=MODEL)
    except ClaudeRunFailed as err:
        log_event(logger, logging.WARNING, "checkpoint.failed", "A checkpoint could not be written")
        return _record_failure(session_id, checkpoints, str(err))
    return session_log_service.add_checkpoint(
        session_id, summary=answer[:MAX_SUMMARY_CHARS], source="ledger", state="ok", through_line=total
    )


def read_row(session_id: str, checkpoint_id: Optional[int]) -> tuple[Optional[str], str]:
    """`(time, full text)` of one row of the checkpoint history: a checkpoint, or the Started row when
    `checkpoint_id` is None. NotFound for an unknown row; InvalidInput for a checkpoint with no summary."""
    if checkpoint_id is None:
        transcript = next(iter(claude_transcripts.load_transcripts([session_id])), None)
        if transcript is None:
            raise NotFound(f"Unknown session {session_id}")
        started = transcript.started_at.isoformat() if transcript.started_at else None
        return started, transcript.first_prompt
    checkpoint = store.get_checkpoint(session_id, checkpoint_id)
    if checkpoint is None:
        raise NotFound(f"Unknown checkpoint {checkpoint_id}")
    if checkpoint["state"] != "ok" or not checkpoint["summary"]:
        raise InvalidInput("Only a checkpoint with a summary can be flagged")
    return checkpoint["created_at"], checkpoint["summary"]


def _path_of(session_id: str):
    transcript = next(iter(claude_transcripts.load_transcripts([session_id])), None)
    if transcript is None:
        raise NotFound(f"Unknown session {session_id}")
    return transcript.path


def plan(session_id: str) -> dict[str, Any]:
    """What a summary run would send, worked out from the exact prompt it would use and without calling
    Claude: `{model, input_tokens, reply_cap_tokens, nothing_new}`. EstimateFailed when the transcript
    cannot be read."""
    path = _path_of(session_id)
    try:
        prompt, _, _ = build_prompt(session_id, path, strict=True)
    except OSError as err:
        raise EstimateFailed("The transcript could not be read.") from err
    return {
        "model": MODEL,
        "input_tokens": 0 if prompt is None else tokens_for(prompt),
        "reply_cap_tokens": REPLY_CAP_TOKENS,
        "nothing_new": prompt is None,
    }


def run(session_id: str) -> dict[str, Any]:
    """Summarise one session (the work of a confirmed run). The checkpoint is ok or failed (a failed one is
    saved, so the lines are tried again). Conflict when it has no new text."""
    path = _path_of(session_id)
    with _lock:
        checkpoint = _summarise(session_id, path)
    if checkpoint is None:
        raise Conflict("Nothing new to summarise")
    return checkpoint


def require_own_live_session(session_id: str, local: bool, claimed_session: Optional[str], action: str) -> None:
    """The checks of a tool that writes for a session: only a local caller, only the session the caller's
    `X-Ledger-Session` header names (when it sends one), and only a live one. `action` completes the refusals,
    as in "log a checkpoint"."""
    if not local:
        raise Forbidden(f"Only a session on this machine can {action}")
    if claimed_session and claimed_session != session_id:
        raise Forbidden(f"A session can only {action} for itself")
    if not deps.live.is_live_now(session_id):
        raise InvalidInput("That session is not running now")


def log_session_note(
    session_id: str, note: str, local: bool, claimed_session: Optional[str] = None
) -> dict[str, Any]:
    """A session's own note as a checkpoint. Only a local caller, only a live session, and only the
    session the caller's `X-Ledger-Session` header names (when it sends one)."""
    require_own_live_session(session_id, local, claimed_session, "log a checkpoint")
    text = note.strip()
    if not text:
        raise InvalidInput("A note needs text")
    if len(text) > NOTE_LIMIT:
        raise InvalidInput(f"A note can be at most {NOTE_LIMIT} characters")
    return session_log_service.add_checkpoint(session_id, summary=text, source="session", state="ok")
