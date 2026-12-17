"""The backend's side of the terminal session host: find a running host or start one, then talk to it.

The host is a separate detached process (`python -m app.terminal_host`) that publishes
`{port, secret, pid, protocol}` in `api/.ledger/terminal-host.json`. Every machine-touching part (the process
start, the liveness check, the WebSocket connect) is injectable so tests never start a real host.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import subprocess
import sys
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Awaitable, Callable, Mapping, Optional

from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import InvalidStatus, WebSocketException

from app.core.log_context import get_request_id, log_event
from app.core.terminal_host import (
    ATTACH_PATH_PREFIX,
    ATTACH_PATH_SUFFIX,
    BASE_COMMIT_FIELD,
    CONTROL_PATH,
    DEFAULT_COLS,
    default_ledger_dir,
    DEFAULT_ROWS,
    ERROR_LIMIT,
    ERROR_NOT_FOUND,
    ERROR_SPAWN_FAILED,
    HOST_FILE_NAME,
    HOST_LOG_MAX_BYTES,
    HOST_LOG_NAME,
    HOST_LOG_ROTATED_NAME,
    HOST_LOG_TAIL_BYTES,
    HOST_PROTOCOL,
    LOOPBACK,
    MODE_NEW,
    SECRET_HEADER,
    TRACE_ID_FIELD,
)
from app.infra.no_window import NO_WINDOW

log = logging.getLogger(__name__)

API_DIR = Path(__file__).resolve().parents[2]
HOST_START_TIMEOUT_SECONDS = 15.0
HOST_POLL_SECONDS = 0.1
HOST_STOP_TIMEOUT_SECONDS = 20.0
DEFAULT_BACKEND_PORT = 8501
DETACHED_PROCESS = 0x00000008
CREATE_NEW_PROCESS_GROUP = 0x00000200
_STILL_ACTIVE = 259
_PROCESS_QUERY_LIMITED_INFORMATION = 0x1000


class TerminalHostError(Exception):
    """The session host refused or could not do what was asked."""


class TerminalHostUnavailableError(TerminalHostError):
    """No host is running and none could be started."""


class TerminalHostOutdatedError(TerminalHostError):
    """The running host is older than this backend and still has running sessions, so it cannot be replaced."""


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


def default_backend_url() -> str:
    """This backend's loopback base URL, from the port `python -m app` saved in `LEDGER_PORT`."""
    port = os.environ.get("LEDGER_PORT", "")
    return f"http://{LOOPBACK}:{port if port.isdigit() and int(port) > 0 else DEFAULT_BACKEND_PORT}"


class TerminalHostClient:
    def __init__(
        self,
        ledger_dir: Optional[Path] = None,
        spawn=subprocess.Popen,
        pid_alive: Callable[[int], bool] = pid_is_alive,
        connector: Connector = connect,
        start_timeout: float = HOST_START_TIMEOUT_SECONDS,
        poll_seconds: float = HOST_POLL_SECONDS,
        backend_url: Callable[[], str] = default_backend_url,
        stop_timeout: float = HOST_STOP_TIMEOUT_SECONDS,
    ) -> None:
        ledger_dir = ledger_dir or default_ledger_dir()
        self._host_file = ledger_dir / HOST_FILE_NAME
        self._log_file = ledger_dir / HOST_LOG_NAME
        self._spawn = spawn
        self._pid_alive = pid_alive
        self._connector = connector
        self._start_timeout = start_timeout
        self._poll_seconds = poll_seconds
        self._backend_url = backend_url
        self._stop_timeout = stop_timeout
        self._lock = asyncio.Lock()

    async def ensure_host(self) -> HostInfo:
        """The running host from its file, or a freshly started one when the file is missing or stale.

        A host older than this backend (no `protocol`, or below `HOST_PROTOCOL`) is stopped and replaced
        when it runs no session. One that still runs sessions is returned as it is, so listing and
        attaching keep working, and `start` refuses to start beside it."""
        async with self._lock:
            info = self._read_info()
            if info is not None and await self._is_reachable(info):
                if info.protocol >= HOST_PROTOCOL or not await self._replace_if_idle(info):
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
        permission_mode: Optional[str] = None,
        base_commit: Optional[str] = None,
    ) -> dict[str, Any]:
        """Start a session. `target` holds `target_id`, `path`, `guard_root` and `label`. `max_running`
        is the user's session limit; the host falls back to its default when it is not given. `base_commit`
        is the folder's HEAD commit, the baseline of the Changes tab; an older host ignores it. Against an
        older host that still runs sessions the start is refused: that host speaks another protocol."""
        info = await self.ensure_host()
        if info.protocol < HOST_PROTOCOL:
            raise TerminalHostOutdatedError(
                "the terminal session host was started by an older version and still runs sessions: end "
                "them, or run Stop-Ledger.ps1 and then Start-Ledger.ps1, and try again"
            )
        request: dict[str, Any] = {
            "op": "start", "target": dict(target), "started_by": started_by, "cols": cols, "rows": rows,
            "mode": mode,
        }
        if resume_id is not None:
            request["resume_id"] = resume_id
        if max_running is not None:
            request["max_running"] = max_running
        if permission_mode is not None:
            request["permission_mode"] = permission_mode
        if base_commit is not None:
            request[BASE_COMMIT_FIELD] = base_commit
        return (await self._control(request, info))["session"]

    async def end(self, session_id: str) -> dict[str, Any]:
        return (await self._control({"op": "end", "id": session_id}))["session"]

    async def task_output(self, session_id: str, task_id: str) -> dict[str, Any]:
        """A listed task's output as `{ok, text, truncated, source}`; an unknown session or task is not found."""
        return await self._control({"op": "task_output", "id": session_id, "task_id": task_id})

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
        request = {**request, "backend_url": self._backend_url()}  # the host posts permission requests there
        request_id = get_request_id()
        if request_id:
            request = {**request, TRACE_ID_FIELD: request_id}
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

    async def _replace_if_idle(self, info: HostInfo) -> bool:
        """Stop an older host that runs no session. False when it runs one, and is left alone."""
        listed = (await self._control({"op": "list"}, info))["sessions"]
        if any(session.get("status") == "running" for session in listed):
            return False
        await self._stop_host(info)
        return True

    async def _stop_host(self, info: HostInfo) -> None:
        """Ask the host to shut down (the same `shutdown` request Stop-Ledger.ps1 sends) and wait for its process to go."""
        try:
            await self._control({"op": "shutdown"}, info)
        except TerminalHostUnavailableError:
            pass  # gone already, or unreachable: the liveness wait below decides
        waited = 0.0
        while self._pid_alive(info.pid):
            if waited >= self._stop_timeout:
                raise TerminalHostError("the older terminal host did not stop: run Stop-Ledger.ps1, then Start-Ledger.ps1")
            await asyncio.sleep(self._poll_seconds)
            waited += self._poll_seconds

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

    def _rotate_log(self) -> None:
        """Move a log over the size limit to the `.1` file, replacing an older one. Skipped when the file
        is locked (a host that is still running holds it open on Windows): a start must not fail for it."""
        try:
            if self._log_file.stat().st_size <= HOST_LOG_MAX_BYTES:
                return
            os.replace(self._log_file, self._log_file.with_name(HOST_LOG_ROTATED_NAME))
        except FileNotFoundError:
            return
        except OSError as err:
            log_event(
                log, logging.WARNING, "terminal_host.log_not_rotated", "The terminal host's output log was not rotated",
                log_file=HOST_LOG_NAME, error_type=type(err).__name__,
            )

    def _start_host(self) -> None:
        # The host's output goes to a log file, because a crash while importing happens before the host sets
        # up any logging of its own. Detached, so the host outlives this backend and its console; NO_WINDOW
        # keeps it invisible.
        self._log_file.parent.mkdir(parents=True, exist_ok=True)
        self._rotate_log()
        with self._log_file.open("ab") as host_log:
            started = datetime.now().astimezone().isoformat(timespec="seconds")
            host_log.write(f"--- terminal host start {started} ---\n".encode("utf-8"))
            host_log.flush()
            self._spawn(
                [sys.executable, "-m", "app.terminal_host"],
                cwd=str(API_DIR),
                creationflags=DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | NO_WINDOW,
                stdin=subprocess.DEVNULL,
                stdout=host_log,
                stderr=subprocess.STDOUT,
                close_fds=True,
            )

    def _log_tail(self) -> str:
        try:
            with self._log_file.open("rb") as host_log:
                host_log.seek(0, os.SEEK_END)
                host_log.seek(max(0, host_log.tell() - HOST_LOG_TAIL_BYTES))
                return host_log.read().decode("utf-8", errors="replace")
        except OSError:
            return ""

    async def _wait_for_host(self) -> HostInfo:
        waited = 0.0
        while waited <= self._start_timeout:
            info = self._read_info()
            if info is not None and await self._is_reachable(info):
                return info
            await asyncio.sleep(self._poll_seconds)
            waited += self._poll_seconds
        # The tail is the host's own output (a crash while importing writes its traceback there), kept so the
        # cause of a failed start is in the backend log. It is the one place host output is logged.
        log_event(
            log, logging.ERROR, "terminal_host.start_timeout", "The terminal host did not start in time",
            log_file=HOST_LOG_NAME, log_tail=self._log_tail(),
        )
        raise TerminalHostUnavailableError(
            f"the terminal host did not start in time: see {HOST_LOG_NAME} in the .ledger folder"
        )
