"""Single-use, short-lived tickets that let a browser open one terminal WebSocket.

A browser can't set headers on a WebSocket, so the ticket in the query string is the credential. It is
bound to one portal session and to the device (or `local`) that asked for it, works once and expires
after `ttl` seconds. In memory only: a restart drops every ticket, which is the safe direction.
"""

from __future__ import annotations

import secrets
import threading
import time
from typing import Callable, Optional

TICKET_TTL_SECONDS = 30.0
LOCAL_BOUND = "local"


class TerminalTickets:
    def __init__(self, ttl: float = TICKET_TTL_SECONDS, clock: Callable[[], float] = time.time) -> None:
        self._ttl = ttl
        self._clock = clock
        self._lock = threading.Lock()
        self._tickets: dict[str, tuple[str, str, float]] = {}  # ticket -> (session id, bound to, expires at)

    def issue(self, session_id: str, bound_to: str) -> tuple[str, float]:
        ticket = secrets.token_urlsafe(24)
        with self._lock:
            now = self._clock()
            self._tickets = {t: e for t, e in self._tickets.items() if e[2] > now}
            expires_at = now + self._ttl
            self._tickets[ticket] = (session_id, bound_to, expires_at)
        return ticket, expires_at

    def redeem(self, ticket: str, session_id: str) -> Optional[str]:
        """Who the ticket was bound to (a device id or `local`), once; None for an unknown, used, expired
        or other-session ticket. A ticket for another session is used up too."""
        with self._lock:
            entry = self._tickets.pop(ticket, None)
        if entry is None or entry[2] <= self._clock() or entry[0] != session_id:
            return None
        return entry[1]
