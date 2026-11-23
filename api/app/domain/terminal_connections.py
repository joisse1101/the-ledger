"""The open terminal WebSocket connections, so they can be closed from outside their own request.

Each entry holds the device that opened it (None for the machine's own browser) and a thread-safe
`close(reason)` callable the route supplies. Remote mode turning off closes every non-local one; a
revoke closes one device's. Closing a connection never ends the portal session behind it.
"""

from __future__ import annotations

import itertools
import threading
from dataclasses import dataclass
from typing import Callable, Optional

REASON_REMOTE_OFF = "Remote mode turned off"
REASON_REVOKED = "this device was removed"


@dataclass(frozen=True)
class Connection:
    key: int
    session_id: str
    device_id: Optional[str]
    close: Callable[[str], None]


class ConnectionRegistry:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._keys = itertools.count(1)
        self._connections: dict[int, Connection] = {}

    def register(self, session_id: str, device_id: Optional[str], close: Callable[[str], None]) -> Connection:
        connection = Connection(next(self._keys), session_id, device_id, close)
        with self._lock:
            self._connections[connection.key] = connection
        return connection

    def unregister(self, connection: Connection) -> None:
        with self._lock:
            self._connections.pop(connection.key, None)

    def open_sessions(self, device_id: str) -> list[str]:
        """The portal session ids this device has open, each once."""
        with self._lock:
            ids = [c.session_id for c in self._connections.values() if c.device_id == device_id]
        return list(dict.fromkeys(ids))

    def close_remote(self, reason: str = REASON_REMOTE_OFF) -> None:
        self._close([c for c in self._snapshot() if c.device_id is not None], reason)

    def close_device(self, device_id: str, reason: str = REASON_REVOKED) -> None:
        self._close([c for c in self._snapshot() if c.device_id == device_id], reason)

    def _snapshot(self) -> list[Connection]:
        with self._lock:
            return list(self._connections.values())

    @staticmethod
    def _close(connections: list[Connection], reason: str) -> None:
        for connection in connections:
            connection.close(reason)
