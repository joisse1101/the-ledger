"""What the backend remembers about Claude Code sessions it saw live, so an ended one stays listed.

Memory only: a restart forgets everything. `observe` is fed every fresh read of the live registry; a
session that was there and is gone becomes `ended` with a time, and is dropped once it is older than the
retention. No I/O and no clock of its own, so tests drive it directly.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone
from typing import Callable, Iterable, Optional

from app.core.terminal_host import EXITED_RETENTION_SECONDS


@dataclass(frozen=True)
class SeenSession:
    """One live session as a fresh registry read shows it."""

    session_id: str
    folder: str
    label: str
    started_at: Optional[str] = None


@dataclass(frozen=True)
class RememberedSession:
    session_id: str
    folder: str
    label: str
    started_at: Optional[str]
    last_seen: datetime
    ended_at: Optional[datetime] = None
    # The portal terminal that ran this session, once a list noticed it. Such a session is shown by its
    # portal row, never as a terminal-started one.
    terminal_id: Optional[str] = None


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class SessionMemory:
    def __init__(
        self,
        clock: Callable[[], datetime] = _utc_now,
        retention_seconds: float = EXITED_RETENTION_SECONDS,
    ) -> None:
        self._clock = clock
        self._retention = timedelta(seconds=retention_seconds)
        self._lock = threading.Lock()
        self._sessions: dict[str, RememberedSession] = {}

    def observe(self, live: Iterable[SeenSession]) -> None:
        """Record the sessions live now; mark those seen before and absent now as ended."""
        now = self._clock()
        seen = {s.session_id: s for s in live}
        with self._lock:
            for session_id, s in seen.items():
                previous = self._sessions.get(session_id)
                terminal_id = previous.terminal_id if previous else None
                self._sessions[session_id] = RememberedSession(
                    s.session_id, s.folder, s.label, s.started_at, last_seen=now, terminal_id=terminal_id
                )
            for session_id, remembered in list(self._sessions.items()):
                if session_id not in seen and remembered.ended_at is None:
                    self._sessions[session_id] = replace(remembered, ended_at=now)
            self._drop_expired(now)

    def note_terminal(self, session_id: str, terminal_id: str) -> None:
        """Remember that a portal terminal ran this session (a no-op for a session never seen live)."""
        with self._lock:
            remembered = self._sessions.get(session_id)
            if remembered is not None and remembered.terminal_id != terminal_id:
                self._sessions[session_id] = replace(remembered, terminal_id=terminal_id)

    def ended(self) -> list[RememberedSession]:
        """The sessions that stopped being live within the retention, most recently ended first."""
        with self._lock:
            self._drop_expired(self._clock())
            gone = [s for s in self._sessions.values() if s.ended_at is not None]
        return sorted(gone, key=lambda s: s.ended_at, reverse=True)

    def _drop_expired(self, now: datetime) -> None:
        """The caller holds the lock."""
        for session_id, remembered in list(self._sessions.items()):
            if remembered.ended_at is not None and now - remembered.ended_at >= self._retention:
                del self._sessions[session_id]
