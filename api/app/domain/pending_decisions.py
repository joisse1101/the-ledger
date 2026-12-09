"""In-memory store for live sessions' pending prompts, plus the Remote mode switch.

Ephemeral and lock-guarded, mirroring live_snapshot.py's pattern - nothing here touches disk. The
relay hook (a PermissionRequest hook) registers every prompt its session is about to show, then waits
on it; whichever surface answers first wins. A dashboard answer resolves the waiting hook request. A
terminal answer is never heard directly, so sweep() notices it from the session's transcript (a line
written after the prompt was registered) and releases the hook with no answer. A maximum age is the
backstop for anything else. Remote mode is only state here - the routes apply it as an access gate.

A portal prompt (from a session the Ledger's own session host runs) has no terminal dialog, so it
is exempt from both the sweep and the maximum age: it waits until answered, or until its wait is
cancelled (the host's request ended), which removes it.

Auto-approve is per-session state kept beside the prompts: while it is on, a prompt that
auto_approve_policy allows is answered `allow` the moment it registers (and, when it is switched on,
the ones already waiting). Like Remote mode it is memory only and expires on its own.
"""

from __future__ import annotations

import asyncio
import logging
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Iterable, Optional

from app.core.log_context import log_event
from app.domain.auto_approve_policy import is_auto_approvable

logger = logging.getLogger(__name__)

PROMPT_MAX_AGE_SECONDS = 30 * 60.0
AUTO_APPROVE_TTL_SECONDS = 8 * 60 * 60.0


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


@dataclass
class _Prompt:
    id: str
    session_id: str
    tool_name: str
    tool_input: dict
    created_at: float  # the store's monotonic clock: for the max-age backstop
    created_wall: datetime  # compared against transcript line timestamps
    loop: Optional[asyncio.AbstractEventLoop]
    event: asyncio.Event = field(default_factory=asyncio.Event)
    answer: Optional[dict[str, Any]] = None
    portal: bool = False  # no terminal dialog: never swept, never aged out


class PendingDecisions:
    def __init__(
        self,
        max_age: float = PROMPT_MAX_AGE_SECONDS,
        auto_approve_ttl: float = AUTO_APPROVE_TTL_SECONDS,
        clock: Callable[[], float] = time.monotonic,
        wall_clock: Callable[[], datetime] = _utcnow,
    ) -> None:
        self._max_age = max_age
        self._auto_approve_ttl = auto_approve_ttl
        self._clock = clock
        self._wall_clock = wall_clock
        self._lock = threading.Lock()
        self._prompts: dict[str, list[_Prompt]] = {}
        self._remote_expires: Optional[float] = None  # None = off
        self._remote_expires_at: Optional[datetime] = None
        # session id -> (monotonic expiry, owner); owner is None for the PC, else a device id
        self._auto_approve: dict[str, tuple[float, Optional[str]]] = {}
        self._last_auto_approved: dict[str, dict[str, str]] = {}
        self._relay_hook_seen = False

    # ------------------------------------------------------------ Remote mode

    def _remote_enabled(self) -> bool:
        """Whether Remote mode is on right now, switching it off if it has expired. Caller holds the lock."""
        if self._remote_expires is not None and self._clock() >= self._remote_expires:
            self._remote_expires = None
            self._remote_expires_at = None
            self._drop_device_auto_approve()
        return self._remote_expires is not None

    def _drop_device_auto_approve(self) -> None:
        """Forget every auto-approve entry a device switched on. Caller holds the lock."""
        for session_id in [sid for sid, (_, owner) in self._auto_approve.items() if owner is not None]:
            del self._auto_approve[session_id]

    def set_remote_mode(self, enabled: bool, lifetime_seconds: Optional[float] = None) -> None:
        """Turn Remote mode on for `lifetime_seconds` (required when enabling), or off.

        A device's auto-approve ends with the Remote mode session that allowed it, so every
        point that learns Remote mode is off drops the device-owned entries.
        """
        if enabled and lifetime_seconds is None:
            raise ValueError("turning Remote mode on needs a lifetime in seconds")
        with self._lock:
            if enabled:
                if not self._remote_enabled():  # also observes an unnoticed expiry
                    self._drop_device_auto_approve()  # nothing a device set may outlive its Remote session
                self._remote_expires = self._clock() + lifetime_seconds
                self._remote_expires_at = self._wall_clock() + timedelta(seconds=lifetime_seconds)
            else:
                self._remote_expires = None
                self._remote_expires_at = None
                self._drop_device_auto_approve()

    def remote_mode(self) -> dict[str, Any]:
        """`{enabled, expires_at}` for the API; expires_at is an ISO timestamp, None when off."""
        with self._lock:
            enabled = self._remote_enabled()
            return {"enabled": enabled, "expires_at": self._remote_expires_at.isoformat() if enabled else None}

    def remote_mode_enabled(self) -> bool:
        with self._lock:
            return self._remote_enabled()

    # ------------------------------------------------------------ auto-approve

    def set_auto_approve(self, session_id: str, enabled: bool, owner: Optional[str] = None) -> None:
        """Switch the session's auto-approve on or off. `owner` is None for the PC, else a device id.

        The latest switch-on owns the entry and restarts its limit; switching off clears it whoever owns it.
        """
        with self._lock:
            if enabled:
                self._auto_approve[session_id] = (self._clock() + self._auto_approve_ttl, owner)
            else:
                self._auto_approve.pop(session_id, None)

    def _live_auto_approve(self, session_id: str) -> Optional[tuple[float, Optional[str]]]:
        """The session's entry if it still counts: unexpired, and a device's only while Remote mode is on.

        Drops an expired entry. Caller holds the lock.
        """
        entry = self._auto_approve.get(session_id)
        if entry is None:
            return None
        expires, owner = entry
        if self._clock() >= expires:
            del self._auto_approve[session_id]
            return None
        if owner is not None and not self._remote_enabled():
            return None  # _remote_enabled() has dropped it, or Remote mode never saw it on
        return entry

    def auto_approve_enabled(self, session_id: str) -> bool:
        """Whether the session auto-approves right now, switching it off if it has expired."""
        with self._lock:
            return self._live_auto_approve(session_id) is not None

    def auto_approve_owner(self, session_id: str) -> Optional[str]:
        """The device id that switched the session on, or None when off, expired or set by the PC."""
        with self._lock:
            entry = self._live_auto_approve(session_id)
            return entry[1] if entry is not None else None

    def clear_auto_approve_by(self, device_id: str) -> None:
        """Remove only the auto-approve entries `device_id` switched on."""
        with self._lock:
            for session_id in [sid for sid, (_, owner) in self._auto_approve.items() if owner == device_id]:
                del self._auto_approve[session_id]

    def last_auto_approved(self, session_id: str) -> Optional[dict[str, str]]:
        """`{tool_name, at}` of the latest prompt approved for the session, if any."""
        with self._lock:
            return self._last_auto_approved.get(session_id)

    def relay_hook_seen(self) -> bool:
        """True once any prompt has registered since this store was made (a restart resets it)."""
        with self._lock:
            return self._relay_hook_seen

    def prune_auto_approve(self, live_session_ids: Iterable[str]) -> None:
        """Forget the flag and last approval of every session that is no longer live."""
        live = set(live_session_ids)
        with self._lock:
            for state in (self._auto_approve, self._last_auto_approved):
                for session_id in [sid for sid in state if sid not in live]:
                    del state[session_id]

    def approve_pending(self, session_id: str) -> int:
        """Answer `allow` to each of the session's pending prompts that auto-approve may; returns how many.

        Safe to run more than once or from two places at once: answer() is False for a prompt that
        is already gone, so a prompt is only ever approved (and counted) once.
        """
        approved = 0
        for prompt in self.for_session(session_id):
            if not is_auto_approvable(prompt["tool_name"], prompt["tool_input"]):
                continue
            if not self.answer(session_id, prompt["id"], {"decision": "allow"}):
                continue
            with self._lock:
                self._last_auto_approved[session_id] = {
                    "tool_name": prompt["tool_name"],
                    "at": self._wall_clock().isoformat(),
                }
            # The prompt's tool_input can hold secrets, so only the tool name is logged.
            log_event(
                logger, logging.INFO, "prompt.auto_approved", "A prompt was approved automatically",
                session=session_id, tool=prompt["tool_name"],
            )
            approved += 1
        return approved

    # ------------------------------------------------------------ prompts

    def register(self, session_id: str, tool_name: str, tool_input: dict, portal: bool = False) -> str:
        """Store a new pending prompt for the session and return its API-generated id.

        Call from the event loop that will wait on it (request_decision does), so a release from
        another thread can wake it safely.
        """
        try:
            loop: Optional[asyncio.AbstractEventLoop] = asyncio.get_running_loop()
        except RuntimeError:
            loop = None
        prompt = _Prompt(
            id=uuid.uuid4().hex,
            session_id=session_id,
            tool_name=tool_name,
            tool_input=tool_input,
            created_at=self._clock(),
            created_wall=self._wall_clock(),
            loop=loop,
            portal=portal,
        )
        with self._lock:
            self._prompts.setdefault(session_id, []).append(prompt)
            self._relay_hook_seen = True
        return prompt.id

    def _find(self, session_id: str, prompt_id: str) -> Optional[_Prompt]:
        return next((p for p in self._prompts.get(session_id, []) if p.id == prompt_id), None)

    def _remove(self, prompt: _Prompt) -> None:
        """Drop the prompt from its session's list. Caller holds the lock."""
        remaining = [p for p in self._prompts.get(prompt.session_id, []) if p is not prompt]
        if remaining:
            self._prompts[prompt.session_id] = remaining
        else:
            self._prompts.pop(prompt.session_id, None)

    @staticmethod
    def _release(prompt: _Prompt) -> None:
        """Wake whoever is waiting on the prompt, from whichever thread this runs on.

        asyncio.Event isn't safe to set() from another thread (a plain `def` route runs in
        Starlette's threadpool), so hop onto the waiter's own loop when there is one.
        """
        if prompt.loop is None:
            prompt.event.set()
            return
        try:
            prompt.loop.call_soon_threadsafe(prompt.event.set)
        except RuntimeError:  # the loop is already closed: nobody is left waiting
            pass

    def for_session(self, session_id: str) -> list[dict[str, Any]]:
        """The session's pending prompts, oldest first."""
        with self._lock:
            return [
                {"id": p.id, "tool_name": p.tool_name, "tool_input": p.tool_input}
                for p in self._prompts.get(session_id, [])
            ]

    def peek(self, session_id: str) -> Optional[dict[str, Any]]:
        """The session's oldest pending prompt, if any - for /api/live's `pending_decision`."""
        prompts = self.for_session(session_id)
        return prompts[0] if prompts else None

    def get(self, session_id: str, prompt_id: str) -> Optional[dict[str, Any]]:
        """One pending prompt, for validating an answer against it."""
        with self._lock:
            prompt = self._find(session_id, prompt_id)
            if prompt is None:
                return None
            return {"id": prompt.id, "tool_name": prompt.tool_name, "tool_input": prompt.tool_input,
                    "portal": prompt.portal}

    def answer(self, session_id: str, prompt_id: str, answer: dict[str, Any]) -> bool:
        """Resolve the prompt with `answer`. False means it is gone (answered, cleared or expired) -
        the caller should treat that as a 409."""
        with self._lock:
            prompt = self._find(session_id, prompt_id)
            if prompt is None:
                return False
            prompt.answer = answer
            self._remove(prompt)
        self._release(prompt)
        return True

    def clear(self, session_id: str, prompt_id: str) -> bool:
        """Drop the prompt without an answer, releasing its waiter with "no answer"."""
        with self._lock:
            prompt = self._find(session_id, prompt_id)
            if prompt is None:
                return False
            self._remove(prompt)
        self._release(prompt)
        return True

    def sweep(self, latest_activity: Callable[[str], Optional[datetime]]) -> list[str]:
        """Clear every prompt whose session has moved on, or that outlived the maximum age.

        `latest_activity(session_id)` is the timestamp of the newest `user` line in that session's
        transcript (None when unknown). Such a line stamped after the prompt was registered is the
        tool result, i.e. the prompt was answered somewhere else. Returns the cleared prompt ids.
        """
        now = self._clock()
        with self._lock:
            candidates = [p for prompts in self._prompts.values() for p in prompts if not p.portal]

        cleared: list[_Prompt] = []
        for prompt in candidates:
            if now - prompt.created_at >= self._max_age:
                cleared.append(prompt)
                continue
            try:
                latest = latest_activity(prompt.session_id)
            except Exception:  # one unreadable transcript must not stop the rest
                continue
            if latest is not None and latest > prompt.created_wall:
                cleared.append(prompt)

        released: list[str] = []
        for prompt in cleared:
            with self._lock:
                if self._find(prompt.session_id, prompt.id) is None:
                    continue  # answered while we were reading transcripts
                self._remove(prompt)
            self._release(prompt)
            released.append(prompt.id)
        return released

    async def request_decision(
        self, session_id: str, tool_name: str, tool_input: dict, portal: bool = False
    ) -> dict[str, Any]:
        """Called by the relay hook's request: register the prompt and wait for its answer.

        Returns the answer (`{decision: "allow"}`, `{decision: "deny", reason}` or `{decision:
        "answer", answers}`), or `{decision: None}` when it was cleared, timed out or the hook's
        connection dropped - the hook then prints nothing and the terminal dialog stays the only way.

        A portal prompt has no timeout: it waits until answered or cleared, and a cancelled wait
        removes it (the `finally` below), so no surface keeps showing a prompt nobody awaits.
        """
        prompt_id = self.register(session_id, tool_name, tool_input, portal)
        with self._lock:
            prompt = self._find(session_id, prompt_id)
        assert prompt is not None

        # Check the flag after registering: pairs with set_enabled() setting the flag before it
        # scans what is pending, so a prompt racing the switch is caught by one side or the other.
        if self.auto_approve_enabled(session_id):
            self.approve_pending(session_id)

        try:
            await asyncio.wait_for(prompt.event.wait(), timeout=None if portal else self._max_age)
        except asyncio.TimeoutError:
            pass
        finally:
            with self._lock:
                if self._find(session_id, prompt_id) is not None:
                    self._remove(prompt)

        return prompt.answer or {"decision": None}
