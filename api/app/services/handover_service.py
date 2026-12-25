"""The Ledger's handovers: when the user asks, a headless Sonnet run writes a
note for whoever picks the work up (goal, done, open decisions, next step, files touched).

The note is saved twice: in the handovers table (the Timeline card shows it and the session becomes Handed
over) and as a file in Claude Code's project memory, `~/.claude/projects/<folder>/memory/`, so a later
session in that folder can read it. A failed run is remembered and never retried on its own; the card offers Retry, which goes back through the confirmation. Everything that starts `claude` goes through `cli`, which tests replace.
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
from app.domain.context import tail
from app.domain.session_status import claude_call_block_reason
from app.infra.claude_cli import ClaudeCli, ClaudeRunFailed
from app.repositories import claude_transcripts, session_log_store as store
from app.repositories.db import paths
from app.services import checkpoint_service, follow_up_service, handover_files, handover_point, session_log_service
from app.services.errors import Conflict, EstimateFailed, InvalidInput, NotFound

logger = logging.getLogger(__name__)

cli = ClaudeCli()

MODEL = "sonnet"
MAX_PROMPT_CHARS = 60_000
MAX_HANDOVER_CHARS = 8_000
MEMORY_INDEX = handover_files.MEMORY_INDEX
REPLY_CAP_TOKENS = MAX_HANDOVER_CHARS // checkpoint_service.CHARS_PER_TOKEN  # 2,000

_INSTRUCTIONS = (
    "You write a handover note for a coding session that has gone quiet, for whoever continues the work in "
    "a fresh session. Reply in Markdown with exactly these five sections, in this order, and nothing else: "
    "'## Goal', '## Done', '## Open decisions', '## Next step', '## Files touched'. Be specific and short: "
    "bullets, file paths, commands. Write 'None' under a section with nothing to say. Keep the whole reply "
    "under about 2,000 tokens (8,000 characters)."
)

# Two runs must not write one handover twice at once.
_lock = threading.Lock()
# Two saves of one session must not make two follow-ups. Not `_lock`, which is held for a whole Claude run.
_session_lock = threading.Lock()
# The line that marks the installed skill file as the Ledger's (`hooks/ledgerSkills/handover/SKILL.md`).
SKILL_MARKER = "<!-- ledger-skill: handover -->"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _stopped_at(note: str, point: Optional[handover_point.ResolvedPoint]) -> str:
    """What the user said about where the work stopped, as the prompt holds it; "" when they said nothing."""
    parts = []
    if point is not None:
        parts.append(f"The user says the work stopped at this point:\n{point.text}")
    if note:
        parts.append(f"The user's note:\n{note}")
    return "".join(f"{part}\n\n" for part in parts)


def _prompt(title: str, checkpoint: str, text: str, stopped: str) -> str:
    kept = text[-MAX_PROMPT_CHARS:]
    before = f"Latest progress checkpoint:\n{checkpoint}\n\n" if checkpoint else ""
    return f"{_INSTRUCTIONS}\n\n{stopped}Session title: {title}\n\n{before}Transcript:\n{kept}\n"


def memory_dir(cwd: str) -> Path:
    return handover_files.memory_dir(cwd)


def _save_to_memory(cwd: str, session_id: str, title: str, text: str, when: datetime, earlier: int = 0) -> str:
    """Write the handover file and index it. Returns the file name, or "" when the folder is not writable
    (the handover is still kept in the history store)."""
    name = handover_files.file_name(title, session_id, earlier)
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


def _transcript_of(session_id: str):
    transcript = next(iter(claude_transcripts.load_transcripts([session_id])), None)
    if transcript is None:
        raise NotFound(f"Unknown session {session_id}")
    return transcript


def _build(
    session_id: str, strict: bool = False, note: str = "", point: Optional[handover_point.ResolvedPoint] = None
):
    """The one prompt builder, shared by `plan` and the run: `(transcript, prompt)`. The prompt is None when
    the session has no text to write a handover from."""
    transcript = _transcript_of(session_id)
    text, _ = checkpoint_service.new_text(transcript.path, 0, strict)
    if not text:
        return transcript, None
    checkpoints = store.list_checkpoints(session_id)
    summary = next((c["summary"] for c in checkpoints if c["state"] == "ok"), "")
    return transcript, _prompt(transcript.title, summary, text, _stopped_at(note, point))


def _resolve(session_id: str, point: Optional[handover_point.Point]) -> Optional[handover_point.ResolvedPoint]:
    return None if point is None else handover_point.resolve(session_id, point)


def plan(session_id: str, note: str = "", point: Optional[handover_point.Point] = None) -> dict[str, Any]:
    """What a handover run would send, worked out from the exact prompt it would use (`note` and `point`
    included) and without calling Claude: `{model, input_tokens, reply_cap_tokens, nothing_new}`. NotFound or
    Conflict for a point that is unknown or already flagged; EstimateFailed when the transcript cannot be read."""
    resolved = _resolve(session_id, point)
    try:
        _, prompt = _build(session_id, strict=True, note=note.strip(), point=resolved)
    except OSError as err:
        raise EstimateFailed("The transcript could not be read.") from err
    return {
        "model": MODEL,
        "input_tokens": 0 if prompt is None else checkpoint_service.tokens_for(prompt),
        "reply_cap_tokens": REPLY_CAP_TOKENS,
        "nothing_new": prompt is None,
    }


def _write(
    session_id: str, note: str = "", point: Optional[handover_point.ResolvedPoint] = None
) -> Optional[dict[str, Any]]:
    """Write one session's handover, or record the failure. None when there is nothing to write from.
    The project folder comes from the transcript, so an Ended session works. The caller holds `_lock`."""
    transcript, prompt = _build(session_id, note=note, point=point)
    if prompt is None:
        return None
    # Counted before the run, so a message sent while Claude writes still counts as carrying on.
    message_count = claude_transcripts.current_message_count(transcript)
    try:
        answer = cli.ask(prompt, model=MODEL)
    except ClaudeRunFailed as err:
        log_event(logger, logging.WARNING, "handover.failed", "A handover could not be written")
        store.record_handover_failure(session_id, _now().isoformat(), str(err))
        return None
    when = _now()
    cwd = transcript.cwd or deps.live.cwd_for(session_id) or ""
    earlier = store.count_handovers(session_id)
    pointer = _save_to_memory(cwd, session_id, transcript.title, answer[:MAX_HANDOVER_CHARS], when, earlier)
    saved = session_log_service.save_handover(
        session_id, answer[:MAX_HANDOVER_CHARS], pointer, message_count=message_count
    )
    store.clear_handover_failure(session_id)
    log_event(logger, logging.INFO, "handover.written", "A handover was written", saved_to_memory=bool(pointer))
    return saved


def save_from_session(
    session_id: str, file_name: str, note: str, local: bool, claimed_session: Optional[str] = None
) -> dict[str, Any]:
    """Save the handover file a live session wrote in its own project memory, with no Claude run, and make or
    update its follow-up with the user's `note`. The caller checks are those of a session's checkpoint. The
    file and the memory index are only read and left alone. Returns `{number, title, session_id, file_name}`."""
    checkpoint_service.require_own_live_session(session_id, local, claimed_session, "save a handover")
    transcript = tail.transcript_path(session_id, deps.live.cwd_for(session_id) or "")
    if transcript is None:
        raise InvalidInput("This session has no transcript yet, so its memory folder is not known")
    text = handover_files.read_session_file(transcript.parent, file_name, MAX_HANDOVER_CHARS)
    body = handover_files.without_frontmatter(text)
    if not body:
        raise InvalidInput(f"{file_name} is empty")
    with _session_lock:
        # No message count yet: the turn that is saving still runs (see `follow_up_service.reconcile`).
        saved = session_log_service.save_handover(session_id, body, file_name, source="session")
        store.clear_handover_failure(session_id)
        follow_up = after_handover_saved(session_id, saved, note=note.strip())
    if "error" in follow_up:
        raise Conflict(follow_up["error"])
    log_event(logger, logging.INFO, "handover.saved_by_session", "A session saved its own handover",
              follow_up=follow_up["id"])
    return {
        "number": follow_up["id"], "title": follow_up["title"], "session_id": session_id, "file_name": file_name,
    }


def command_installed() -> bool:
    """Whether the Ledger's `/handover` skill is installed: its file holds the marker line. False for no file,
    an unreadable one, or a skill of the user's own."""
    skill = paths.claude_dir() / "skills" / "handover" / "SKILL.md"
    try:
        text = skill.read_text(encoding="utf-8-sig")
    except (OSError, UnicodeDecodeError):
        return False
    return any(line.strip() == SKILL_MARKER for line in text.splitlines())


def _live_item(session_id: str) -> Optional[dict[str, Any]]:
    return next((i for i in deps.live.get() if i["session_id"] == session_id), None)


def after_handover_saved(
    session_id: str, handover: dict[str, Any], note: str = "",
    add_point: Optional[follow_up_service.AddPoint] = None,
) -> Optional[dict[str, Any]]:
    """The one hook that runs once after a handover is saved: it makes (or updates) the handover's follow-up,
    with no Claude call, and returns `{id, title, status}`, or `{"error": ...}` when it could not be made. It
    never raises, so a failed follow-up never undoes the handover."""
    return follow_up_service.create_for_handover(session_id, handover, note, add_point)


def run(session_id: str, note: str = "", point: Optional[handover_point.Point] = None) -> dict[str, Any]:
    """Write the handover (the work of a confirmed run). Allowed for Your turn, Ended and Handed over
    sessions (the status helper decides); a Handed over one gets a new latest handover. A failed run saves
    nothing, keeps its reason in `handover_failures` and raises Conflict with it. `note` and `point` (where the
    work stopped) go into the prompt, and on a saved handover onto its follow-up, the point as a flag. Returns
    `{handover, follow_up}`; `follow_up` is what `after_handover_saved` gave."""
    _transcript_of(session_id)
    reason = claude_call_block_reason(session_log_service.status_of(session_id))
    if reason:
        raise Conflict(reason)
    note = note.strip()
    with _lock:
        resolved = _resolve(session_id, point)
        saved = _write(session_id, note, resolved)
    if saved is None:
        failure = store.handover_failures([session_id]).get(session_id)
        raise Conflict(failure["error"] if failure else "Nothing to write a handover from")
    extra: dict[str, Any] = {} if not note and resolved is None else {
        "note": note, "add_point": None if resolved is None else resolved.attach,
    }
    return {"handover": saved, "follow_up": after_handover_saved(session_id, saved, **extra)}
