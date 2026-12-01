"""Coalesced, thread-safe view of the live session registry for the API.

Every connected browser polls /api/live every ~2s. `claude_sessions` and
`app/domain/context/` keep module-level caches written for a single script thread, so
all reads of them go through one lock, and a result younger than the TTL is
served as is - N devices cost about one recompute per TTL, not N.
"""

from __future__ import annotations

import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Optional

from app.domain.compact_grade import grade_compact
from app.domain.context import formatting, tail
from app.domain.session_memory import SeenSession
from app.repositories.db import queries
from app.repositories import claude_sessions

LIVE_TTL_SECONDS = 1.0


def _iso(value) -> Optional[str]:
    return value.isoformat() if value else None


def _recency(session) -> tuple:
    """Sort key, higher is newer: last update, then start, then pid. A missing time is the oldest."""
    def stamp(value):
        return (value is not None, value.timestamp() if value else 0.0)

    return stamp(session.updated_at), stamp(session.started_at), session.pid


def _merge_by_session_id(sessions: list) -> list[tuple[Any, list[int]]]:
    """One (winning session, all its pids) per session id, in the loaded order of first appearance.

    Two processes can run one session id (a portal terminal continuing a session that is still
    running elsewhere); the newest registry entry wins and the winner's pid comes first.
    """
    groups: dict[str, list] = {}
    for s in sessions:
        groups.setdefault(s.session_id, []).append(s)
    merged = []
    for group in groups.values():
        ranked = sorted(group, key=_recency, reverse=True)
        merged.append((ranked[0], [s.pid for s in ranked]))
    return merged


class LiveSnapshot:
    def __init__(
        self,
        load_sessions: Optional[Callable[[], list]] = None,
        live_context: Optional[Callable[[str, str], Any]] = None,
        latest_activity: Optional[Callable[[str, str], Optional[datetime]]] = None,
        git_branches: Optional[Callable[[list[str]], dict[str, str]]] = None,
        ttl: float = LIVE_TTL_SECONDS,
        clock: Callable[[], float] = time.monotonic,
        now: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
        on_refresh: Optional[Callable[[list[SeenSession]], None]] = None,
        is_running: Optional[Callable[[int], bool]] = None,
    ) -> None:
        # Resolved late so tests (and callers) can patch the underlying modules.
        # `is_running` is the process-liveness check, handed in because domain cannot import infra.
        self._load_sessions = load_sessions or (
            lambda: claude_sessions.load_sessions(is_running=is_running)
        )
        self._live_context = live_context or (
            lambda session_id, cwd: tail.live_context(session_id, cwd)
        )
        self._latest_activity = latest_activity or (
            lambda session_id, cwd: tail.latest_activity(session_id, cwd)
        )
        self._git_branches = git_branches or (lambda ids: queries.git_branches(ids))
        self._ttl = ttl
        self._clock = clock
        self._now = now
        # Told about every fresh registry read, so a session memory sees each poll.
        self._on_refresh = on_refresh
        self._lock = threading.Lock()
        self._computed_at: Optional[float] = None
        self._items: list[dict[str, Any]] = []
        self._cwds: dict[str, str] = {}

    def _ensure_fresh(self) -> None:
        """Recompute if the last result is older than the TTL. The caller holds the lock."""
        now = self._clock()
        if self._computed_at is None or now - self._computed_at >= self._ttl:
            merged = _merge_by_session_id(self._load_sessions())
            sessions = [s for s, _ in merged]
            branches = self._branches([s.session_id for s in sessions])
            self._items = [self._item(s, branches.get(s.session_id, ""), pids) for s, pids in merged]
            self._cwds = {s.session_id: s.cwd for s in sessions}
            self._computed_at = now
            if self._on_refresh is not None:
                self._on_refresh([self._seen(s) for s in sessions])

    def get(self) -> list[dict[str, Any]]:
        """The live sessions, newest-updated first, each with its `context` (or None)."""
        with self._lock:
            self._ensure_fresh()
            return self._items

    def live_ids(self) -> set[str]:
        return {item["session_id"] for item in self.get()}

    def cwd_for(self, session_id: str) -> Optional[str]:
        """The registry's working directory for a live session, or None. Never sent to clients."""
        with self._lock:
            self._ensure_fresh()
            return self._cwds.get(session_id)

    def live_cwds(self) -> set[str]:
        """The registry's working directories of the live sessions. Never sent to clients."""
        with self._lock:
            self._ensure_fresh()
            return set(self._cwds.values())

    def latest_activity(self, session_id: str) -> Optional[datetime]:
        """When the live session's transcript last got a line, or None (unknown session included).

        Goes through this lock like every other read of the context modules' caches. Feeds the
        pending-prompt store's sweep, which uses it to tell a prompt was answered elsewhere.
        """
        with self._lock:
            self._ensure_fresh()
            cwd = self._cwds.get(session_id)
            return self._latest_activity(session_id, cwd) if cwd else None

    def is_live_now(self, session_id: str) -> bool:
        """Whether the session is registered right now: a fresh read, never the cached result."""
        with self._lock:
            return any(s.session_id == session_id for s in self._load_sessions())

    def _context(self, session) -> Optional[dict[str, Any]]:
        # One unreadable transcript must not sink the whole list.
        try:
            context = self._live_context(session.session_id, session.cwd)
        except Exception:
            return None
        if not context:
            return None
        return {
            "size": context.size,
            "growth": context.growth,
            "history": list(context.history),
            "label": formatting.format_context(context),
        }

    def _compact(self, session) -> Optional[dict[str, str]]:
        # A failing lookup just means the grade runs from the session's start alone.
        try:
            latest_activity = self._latest_activity(session.session_id, session.cwd)
        except Exception:
            latest_activity = None
        grade = grade_compact(session.started_at, latest_activity, self._now())
        return {"state": grade.state, "since": grade.since.isoformat()} if grade else None

    def _branches(self, session_ids: list[str]) -> dict[str, str]:
        # A missing or unreadable snapshot just means no branch shown, never a failed list.
        try:
            return self._git_branches(session_ids)
        except Exception:
            return {}

    @staticmethod
    def _seen(s) -> SeenSession:
        return SeenSession(s.session_id, s.cwd, s.project or Path(s.cwd).name, _iso(s.started_at))

    def _item(self, s, git_branch: str, pids: list[int]) -> dict[str, Any]:
        return {
            "session_id": s.session_id,
            "pid": s.pid,
            "pids": pids,
            "name": s.name,
            "project": s.project,
            "git_branch": git_branch,
            "title": s.title,
            "status": s.status,
            "kind": s.kind,
            "started_at": _iso(s.started_at),
            "updated_at": _iso(s.updated_at),
            "last_message": s.last_message,
            "first_prompt": s.first_prompt,
            "context": self._context(s),
            "compact": self._compact(s),
        }
