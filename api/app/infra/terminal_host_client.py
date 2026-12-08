"""The backend's side of the terminal session host: find a running host or start one, then talk to it.

The host is a separate detached process (`python -m app.terminal_host`) that publishes
`{port, secret, pid, protocol}` in `api/.ledger/terminal-host.json`. Every machine-touching part (the process
start, the liveness check, the WebSocket connect) is injectable so tests never start a real host.
"""

from __future__ import annotations

import asyncio
import json
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Awaitable, Callable, Mapping, Optional

from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import InvalidStatus, WebSocketException

from app.core.terminal_host import (
    ATTACH_PATH_PREFIX,
    ATTACH_PATH_SUFFIX,
    CONTROL_PATH,
    DEFAULT_COLS,
    default_ledger_dir,
    DEFAULT_ROWS,
    ERROR_LIMIT,
    ERROR_NOT_FOUND,
    ERROR_SPAWN_FAILED,
    HOST_FILE_NAME,
    LOOPBACK,
    MODE_NEW,
    MODE_PROTOCOL,
    SECRET_HEADER,
)
from app.infra.no_window import NO_WINDOW

API_DIR = Path(__file__).resolve().parents[2]
HOST_START_TIMEOUT_SECONDS = 15.0
HOST_POLL_SECONDS = 0.1
DETACHED_PROCESS = 0x00000008
CREATE_NEW_PROCESS_GROUP = 0x00000200
_STILL_ACTIVE = 259
_PROCESS_QUERY_LIMITED_INFORMATION = 0x1000


class TerminalHostError(Exception):
    """The session host refused or could not do what was asked."""


class TerminalHostUnavailableError(TerminalHostError):
    """No host is running and none could be started."""


class TerminalHostOutdatedError(TerminalHostError):
    """The running host is older than the start mode asked for."""


class TerminalSessionLimitError(TerminalHostError):
    """Four portal sessions already run."""


class TerminalSessionNotFoundError(TerminalHostError):
    """The host has no session with that id."""


class TerminalSpawnFailedError(TerminalHostError):
    """The host could not start `claude`."""


_ERRORS = {
    ERROR_LIMIT: TerminalSessionLimitError,
    ERROR_NOT_FOUND: TerminalSessionNotFoundError,
    ERROR_SPAWN_FAILED: TerminalSpawnFailedError,
}


@dataclass(frozen=True)
class HostInfo:
    port: int
    secret: str
    pid: int
    protocol: int = 0  # a host file without a protocol number comes from a host older than the start modes

    def url(self, path: str) -> str:
        return f"ws://{LOOPBACK}:{self.port}{path}"

    def headers(self) -> dict[str, str]:
        return {SECRET_HEADER: self.secret}


def pid_is_alive(pid: int) -> bool:
    """Whether a process with this id is still running (Windows; `os.kill` would terminate it)."""
    import ctypes

    kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
    handle = kernel32.OpenProcess(_PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return False
    try:
        code = ctypes.c_ulong()
        if not kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
            return False
        return code.value == _STILL_ACTIVE
    finally:
        kernel32.CloseHandle(handle)


Connector = Callable[..., Awaitable[ClientConnection]]


class TerminalHostClient:
    def __init__(
        self,
        ledger_dir: Optional[Path] = None,
        spawn=subprocess.Popen,
        pid_alive: Callable[[int], bool] = pid_is_alive,
        connector: Connector = connect,
        start_timeout: float = HOST_START_TIMEOUT_SECONDS,
        poll_seconds: float = HOST_POLL_SECONDS,
    ) -> None:
        self._host_file = (ledger_dir or default_ledger_dir()) / HOST_FILE_NAME
        self._spawn = spawn
        self._pid_alive = pid_alive
        self._connector = connector
        self._start_timeout = start_timeout
        self._poll_seconds = poll_seconds
        self._lock = asyncio.Lock()

    async def ensure_host(self) -> HostInfo:
        """The running host from its file, or a freshly started one when the file is missing or stale."""
        async with self._lock:
            info = self._read_info()
            if info is not None and await self._is_reachable(info):
                return info
            self._host_file.unlink(missing_ok=True)
            self._start_host()
            return await self._wait_for_host()

    async def list_sessions(self) -> list[dict[str, Any]]:
        return (await self._control({"op": "list"}))["sessions"]

    async def list_sessions_if_running(self) -> list[dict[str, Any]]:
        """The host's sessions, or none when no host file exists. Never starts a host: for polled reads."""
        info = self._read_info()
        if info is None:
            return []
        return (await self._control({"op": "list"}, info))["sessions"]

    async def start(
        self,
        target: Mapping[str, str],
        started_by: str,
        cols: int = DEFAULT_COLS,
        rows: int = DEFAULT_ROWS,
        mode: str = MODE_NEW,
        resume_id: Optional[str] = None,
        max_running: Optional[int] = None,
    ) -> dict[str, Any]:
        """Start a session. `target` holds `target_id`, `path`, `guard_root` and `label`. `max_running`
        is the user's session limit; the host falls back to its default when it is not given. A mode other
        than `new` is refused against a host too old to know it, so it never starts a plain new session."""
        info = await self.ensure_host()
        if mode != MODE_NEW and info.protocol < MODE_PROTOCOL:
            raise TerminalHostOutdatedError(
                "the terminal session host is out of date: restart it (Stop-Ledger, then Start-Ledger) "
                f"to use the {mode} mode"
            )
        request: dict[str, Any] = {
            "op": "start", "target": dict(target), "started_by": started_by, "cols": cols, "rows": rows,
            "mode": mode,
        }
        if resume_id is not None:
            request["resume_id"] = resume_id
        if max_running is not None:
            request["max_running"] = max_running
        return (await self._control(request, info))["session"]

    async def end(self, session_id: str) -> dict[str, Any]:
        return (await self._control({"op": "end", "id": session_id}))["session"]

    async def attach(self, session_id: str) -> ClientConnection:
        """An open attach connection: JSON event frames from the host, JSON input frames to it."""
        info = await self.ensure_host()
        url = info.url(f"{ATTACH_PATH_PREFIX}{session_id}{ATTACH_PATH_SUFFIX}")
        try:
            return await self._connector(url, additional_headers=info.headers(), max_size=None)
        except InvalidStatus as err:
            if err.response.status_code == 404:
                raise TerminalSessionNotFoundError(session_id) from err
            raise TerminalHostError(f"the host refused the attach: {err}") from err
        except (OSError, WebSocketException) as err:
            raise TerminalHostUnavailableError(f"could not reach the terminal host: {err}") from err

    async def _control(self, request: dict[str, Any], info: Optional[HostInfo] = None) -> dict[str, Any]:
        info = info or await self.ensure_host()
        try:
            async with await self._connector(info.url(CONTROL_PATH), additional_headers=info.headers()) as ws:
                await ws.send(json.dumps(request))
                reply = json.loads(await ws.recv())
        except (OSError, WebSocketException) as err:
            raise TerminalHostUnavailableError(f"could not reach the terminal host: {err}") from err
        if reply.get("ok"):
            return reply
        error = _ERRORS.get(reply.get("error"), TerminalHostError)
        raise error(reply.get("message", "the terminal host refused the request"))

    def _read_info(self) -> Optional[HostInfo]:
        try:
            raw = json.loads(self._host_file.read_text(encoding="utf-8"))
            return HostInfo(
                port=int(raw["port"]),
                secret=str(raw["secret"]),
                pid=int(raw["pid"]),
                protocol=int(raw.get("protocol", 0)),
            )
        except (OSError, ValueError, KeyError, TypeError):
            return None

    async def _is_reachable(self, info: HostInfo) -> bool:
        if not self._pid_alive(info.pid):
            return False
        try:
            async with await self._connector(info.url(CONTROL_PATH), additional_headers=info.headers()):
                return True
        except (OSError, WebSocketException):
            return False

    def _start_host(self) -> None:
        # Detached, so the host outlives this backend and its console; NO_WINDOW keeps it invisible.
        self._spawn(
            [sys.executable, "-m", "app.terminal_host"],
            cwd=str(API_DIR),
            creationflags=DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | NO_WINDOW,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            close_fds=True,
        )

    async def _wait_for_host(self) -> HostInfo:
        waited = 0.0
        while waited <= self._start_timeout:
            info = self._read_info()
            if info is not None and await self._is_reachable(info):
                return info
            await asyncio.sleep(self._poll_seconds)
            waited += self._poll_seconds
        raise TerminalHostUnavailableError("the terminal host did not start in time")
