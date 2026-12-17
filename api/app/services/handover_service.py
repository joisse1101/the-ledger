"""The Ledger's handovers: when a session has been Your turn for a while, a headless Sonnet run writes a
note for whoever picks the work up (goal, done, open decisions, next step, files touched).

The note is saved twice: in the handovers table (the Timeline card shows it and the session becomes Handed
over) and as a file in Claude Code's project memory, `~/.claude/projects/<folder>/memory/`, so a later
session in that folder can read it. A failed run is remembered once per quiet spell and is never retried on
its own; the card offers Retry. Everything that starts `claude` goes through `cli`, which tests replace.
"""

from __future__ import annotations

import logging
import re
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from app import deps
from app.core.log_context import log_event
from app.domain.session_status import SessionStatus
from app.infra.claude_cli import ClaudeCli, ClaudeRunFailed
from app.repositories import claude_transcripts, session_log_store as store
from app.repositories.db import paths
from app.services import checkpoint_service, session_log_service, settings_service
from app.services.errors import Conflict, NotFound

logger = logging.getLogger(__name__)

cli = ClaudeCli()

MODEL = "sonnet"
MAX_SESSIONS_PER_RUN = 3
MAX_PROMPT_CHARS = 60_000
MAX_HANDOVER_CHARS = 8_000
MEMORY_INDEX = "MEMORY.md"

_INSTRUCTIONS = (
    "You write a handover note for a coding session that has gone quiet, for whoever continues the work in "
    "a fresh session. Reply in Markdown with exactly these five sections, in this order, and nothing else: "
    "'## Goal', '## Done', '## Open decisions', '## Next step', '## Files touched'. Be specific and short: "
    "bullets, file paths, commands. Write 'None' under a section with nothing to say."
)

# A run and a Retry must not write one handover twice at once.
_lock = threading.Lock()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _prompt(title: str, checkpoint: str, text: str) -> str:
    kept = text[-MAX_PROMPT_CHARS:]
    before = f"Latest progress checkpoint:\n{checkpoint}\n\n" if checkpoint else ""
    return f"{_INSTRUCTIONS}\n\nSession title: {title}\n\n{before}Transcript:\n{kept}\n"


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40] or "session"


def memory_dir(cwd: str) -> Path:
    """Claude Code's project memory folder for sessions that run in `cwd`."""
    return paths.projects_dir() / paths.sanitize_project_path(cwd) / "memory"


def _save_to_memory(cwd: str, session_id: str, title: str, text: str, when: datetime) -> str:
    """Write the handover file and index it. Returns the file name, or "" when the folder is not writable
    (the handover is still kept in the history store)."""
    name = f"handover-{_slug(title)}-{session_id[:8]}.md"
    folder = memory_dir(cwd)
    heading = f"Handover: {title}"
    body = (
        f"---\nname: {heading}\n"
        f"description: Handover the Ledger wrote on {when:%Y-%m-%d %H:%M} UTC for session {session_id}; "
        "read it to continue the work\ntype: project\n---\n\n"
        f"{text}\n"
    )
    try:
        folder.mkdir(parents=True, exist_ok=True)
        (folder / name).write_text(body, encoding="utf-8")
        index = folder / MEMORY_INDEX
        existing = index.read_text(encoding="utf-8") if index.exists() else ""
        if f"({name})" not in existing:
            line = f"- [{heading}]({name}) - written by the Ledger when the session went quiet\n"
            index.write_text(existing + ("" if not existing or existing.endswith("\n") else "\n") + line, encoding="utf-8")
    except OSError:
        log_event(logger, logging.WARNING, "handover.memory_failed", "A handover could not be saved to project memory")
        return ""
    return name


def _write(session_id: str, cwd: str) -> Optional[dict[str, Any]]:
    """Write one session's handover, or record the failure. None when there is nothing to write from.
    The caller holds `_lock`."""
    transcript = next(iter(claude_transcripts.load_transcripts([session_id])), None)
    if transcript is None:
        raise NotFound(f"Unknown session {session_id}")
    text, _ = checkpoint_service.new_text(transcript.path, 0)
    if not text:
        return None
    checkpoints = store.list_checkpoints(session_id)
    summary = next((c["summary"] for c in checkpoints if c["state"] == "ok"), "")
    try:
        answer = cli.ask(_prompt(transcript.title, summary, text), model=MODEL)
    except ClaudeRunFailed as err:
        log_event(logger, logging.WARNING, "handover.failed", "A handover could not be written")
        store.record_handover_failure(session_id, _now().isoformat(), str(err))
        return None
    when = _now()
    pointer = _save_to_memory(cwd, session_id, transcript.title, answer[:MAX_HANDOVER_CHARS], when)
    saved = session_log_service.save_handover(session_id, answer[:MAX_HANDOVER_CHARS], pointer)
    store.clear_handover_failure(session_id)
    log_event(logger, logging.INFO, "handover.written", "A handover was written", saved_to_memory=bool(pointer))
    return saved


def _live_item(session_id: str) -> Optional[dict[str, Any]]:
    return next((i for i in deps.live.get() if i["session_id"] == session_id), None)


def run_due(now: Optional[datetime] = None) -> list[dict[str, Any]]:
    """Write a handover for each live session that has been Your turn for the set minutes, is not already
    Handed over and has not failed since it went quiet. At most `MAX_SESSIONS_PER_RUN`."""
    now = now or _now()
    minutes = settings_service.get_handover_minutes()
    items = [i for i in deps.live.get() if i["status"] == SessionStatus.YOUR_TURN.value]
    failures = store.handover_failures([i["session_id"] for i in items])
    written: list[dict[str, Any]] = []
    with _lock:
        for item in items:
            if len(written) >= MAX_SESSIONS_PER_RUN:
                break
            session_id = item["session_id"]
            since = deps.live.last_change(session_id)
            cwd = deps.live.cwd_for(session_id)
            if since is None or cwd is None or (now - since).total_seconds() < minutes * 60:
                continue
            failure = failures.get(session_id)
            if failure is not None and datetime.fromisoformat(failure["created_at"]) >= since:
                continue  # already tried in this quiet spell: only Retry asks again
            saved = _write(session_id, cwd)
            if saved is not None:
                written.append(saved)
    log_event(logger, logging.INFO, "handover.run", "Handover run finished", written=len(written))
    return written


def retry(session_id: str) -> dict[str, Any]:
    """Write the handover now, without waiting. Conflict unless the session is Your turn right now.
    A failed run raises Conflict with the reason, so the card can show it."""
    item = _live_item(session_id)
    if item is None:
        raise NotFound("That session is not running now")
    if item["status"] != SessionStatus.YOUR_TURN.value:
        raise Conflict("A handover can only be written while the session is waiting for you")
    cwd = deps.live.cwd_for(session_id)
    with _lock:
        saved = _write(session_id, cwd or "")
    if saved is None:
        failure = store.handover_failures([session_id]).get(session_id)
        raise Conflict(failure["error"] if failure else "Nothing to write a handover from")
    return saved
