"""Parser for Claude Code's live session registry (~/.claude/sessions/<pid>.json)."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Optional

from app.core import headless
from app.repositories.claude_transcripts import load_transcripts


def sessions_dir() -> Path:
    return Path.home() / ".claude" / "sessions"


@dataclass
class ClaudeSession:
    pid: int
    session_id: str
    cwd: str
    name: str
    status: str
    kind: str
    entrypoint: str
    version: str
    started_at: Optional[datetime]
    updated_at: Optional[datetime]
    status_updated_at: Optional[datetime]
    raw: dict[str, Any] = field(repr=False)
    # A pre-started idle worker, not a conversation anyone opened.
    spare: bool = False
    # Set in load_sessions() from the transcripts table, not just this field.
    project: str = ""
    title: str = ""
    last_message: str = ""
    first_prompt: str = ""
    # The registry's `waitingFor` text while status is `waiting`; empty otherwise.
    waiting_for: str = ""


def _parse_timestamp(value: Any) -> Optional[datetime]:
    if not isinstance(value, (int, float)):
        return None
    return datetime.fromtimestamp(value / 1000)


def _parse_session_file(path: Path) -> Optional[ClaudeSession]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None

    if "pid" not in data or "sessionId" not in data:
        return None

    return ClaudeSession(
        pid=data["pid"],
        session_id=data["sessionId"],
        cwd=data.get("cwd", ""),
        name=data.get("name", ""),
        status=data.get("status", "unknown"),
        kind=data.get("kind", "unknown"),
        entrypoint=data.get("entrypoint", "unknown"),
        version=data.get("version", ""),
        started_at=_parse_timestamp(data.get("startedAt")),
        updated_at=_parse_timestamp(data.get("updatedAt")),
        status_updated_at=_parse_timestamp(data.get("statusUpdatedAt")),
        raw=data,
        spare=data.get("spare") is True,
        project=Path(data.get("cwd", "")).name,
        waiting_for=data.get("waitingFor") if isinstance(data.get("waitingFor"), str) else "",
    )


# path -> (mtime at last parse, parsed session)
_cache: dict[Path, tuple[float, ClaudeSession]] = {}


def _recency(session: ClaudeSession) -> tuple[datetime, int]:
    """Merge rank: the later `updatedAt` (else `startedAt`) wins, then the higher pid."""
    return (session.updated_at or session.started_at or datetime.min, session.pid)


def _merge_by_session_id(sessions: list[ClaudeSession]) -> list[ClaudeSession]:
    newest: dict[str, ClaudeSession] = {}
    for session in sessions:
        best = newest.get(session.session_id)
        if best is None or _recency(session) > _recency(best):
            newest[session.session_id] = session
    return list(newest.values())


def load_sessions(
    directory: Optional[Path] = None,
    is_running: Optional[Callable[[int], bool]] = None,
) -> list[ClaudeSession]:
    """Every live session, newest-updated first (unchanged files are served from a cache).

    Files whose process `is_running` says is gone, spare workers, and the older files of a
    session ID that has several are left out, in that order. `is_running` is checked on every
    call, cached parse or not.
    """
    directory = directory or sessions_dir()
    if not directory.is_dir():
        _cache.clear()
        return []

    seen_paths: set[Path] = set()
    sessions: list[ClaudeSession] = []

    for path in directory.glob("*.json"):
        seen_paths.add(path)
        try:
            mtime = path.stat().st_mtime
        except OSError:
            continue

        cached = _cache.get(path)
        if cached is not None and cached[0] == mtime:
            sessions.append(cached[1])
            continue

        session = _parse_session_file(path)
        if session is None:
            _cache.pop(path, None)
            continue

        _cache[path] = (mtime, session)
        sessions.append(session)

    for stale_path in _cache.keys() - seen_paths:
        del _cache[stale_path]

    if is_running is not None:
        sessions = [session for session in sessions if is_running(session.pid)]
    # The Ledger's own headless runs (the summariser) are never listed.
    sessions = _merge_by_session_id(
        [session for session in sessions if not session.spare and not headless.is_headless_cwd(session.cwd)]
    )

    # Only the live sessions' rows: this runs on every live poll, and the full table is every
    # session ever recorded.
    transcript_by_session_id = {
        transcript.session_id: transcript
        for transcript in load_transcripts([session.session_id for session in sessions])
    }
    for session in sessions:
        transcript = transcript_by_session_id.get(session.session_id)
        if transcript is None:
            continue
        if transcript.project:
            session.project = transcript.project
        session.title = transcript.title
        session.last_message = transcript.last_message
        session.first_prompt = transcript.first_prompt
        # The registry's startedAt is per process, so reopening a session resets it; the
        # transcript's first line is when the conversation really began.
        if transcript.started_at:
            session.started_at = transcript.started_at

    sessions.sort(
        key=lambda session: session.updated_at or datetime.min,
        reverse=True,
    )
    return sessions
