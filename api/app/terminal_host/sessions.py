"""Portal sessions: start `claude` in a pseudo-terminal, buffer its output, fan it out to viewers.

All state lives on the event loop that created the manager. Each pty has a reader thread that hands
chunks to the loop with `call_soon_threadsafe`; everything else runs on the loop, so no locks.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import sys
import threading
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Mapping, Optional

from app.core.terminal_host import (
    DEFAULT_COLS,
    DEFAULT_ROWS,
    EXIT_GRACE_SECONDS,
    EXIT_KEY_PAUSE_SECONDS,
    EXITED_RETENTION_SECONDS,
    IDLE_EXIT_SECONDS,
    MAX_RUNNING_SESSIONS,
    MODE_CONTINUE,
    MODE_NEW,
    MODE_RESUME,
    REPLAY_BUFFER_BYTES,
    START_MODES,
    TERMINALS_DIR_NAME,
)
from app.terminal_host.pty_backend import PtyBackend, PtyHandle, TreeKiller

log = logging.getLogger(__name__)

GUARD_SCRIPT = Path(__file__).resolve().parents[1] / "terminal_guard.py"
GUARD_MATCHER = "Read|Edit|Write|MultiEdit|NotebookEdit|Glob|Grep|Bash|PowerShell"
GUARD_ROOT_ENV = "LEDGER_TERMINAL_ROOT"
SHELL_SCRIPT_SUFFIXES = {".cmd", ".bat"}
PARENT_SESSION_MARKERS = frozenset(
    {
        "AI_AGENT",
        "CLAUDECODE",
        "CLAUDE_CODE_CHILD_NOTES_DIR",
        "CLAUDE_CODE_CHILD_SESSION",
        "CLAUDE_CODE_ENTRYPOINT",
        "CLAUDE_CODE_EXECPATH",
        "CLAUDE_CODE_MESSAGING_SOCKET",
        "CLAUDE_CODE_MESSAGING_TOKEN",
        "CLAUDE_CODE_SESSION_ATTENDED",
        "CLAUDE_CODE_SESSION_ID",
        "CLAUDE_EFFORT",
        "CLAUDE_PID",
    }
)
# What a user types to quit: Ctrl-C clears a half-typed prompt (or stops a running turn), then `/exit`.
# Enter goes separately, so Claude doesn't read `/exit` and Enter as one paste.
CTRL_C = chr(3)
ENTER = chr(13)
EXIT_KEYS = (CTRL_C, "/exit", ENTER)
STATUS_RUNNING = "running"
STATUS_EXITED = "exited"


class SessionLimitError(Exception):
    """Four sessions already run."""


class BadStartError(Exception):
    """The start mode or resume id is not one the host accepts."""


class SessionNotFoundError(Exception):
    """No session has that id."""


class SpawnFailedError(Exception):
    """`claude` could not be found or started."""


@dataclass(frozen=True)
class SessionTarget:
    """A start target the backend already resolved; the host never sees a user-supplied path."""

    target_id: str
    path: str
    guard_root: str
    label: str


@dataclass(frozen=True)
class ExitEvent:
    code: Optional[int]
    ended_at: str


class Viewer:
    """One attached client: the replay bytes, then a queue of live chunks and a final `ExitEvent`."""

    def __init__(self, session: "Session", replay: bytes) -> None:
        self.replay = replay
        self.queue: asyncio.Queue[bytes | ExitEvent] = asyncio.Queue()
        self.session = session

    def close(self) -> None:
        self.session.detach(self)


class Session:
    def __init__(
        self,
        session_id: str,
        target: SessionTarget,
        started_by: str,
        started_at: str,
        handle: PtyHandle,
        settings_file: Path,
        replay_limit: int,
        size: tuple[int, int],
    ) -> None:
        self.id = session_id
        self.target = target
        self.started_by = started_by
        self.started_at = started_at
        self.handle = handle
        self.settings_file = settings_file
        self.status = STATUS_RUNNING
        self.exit_code: Optional[int] = None
        self.ended_at: Optional[str] = None
        self.ended_at_time: Optional[datetime] = None
        self._buffer = bytearray()
        self._replay_limit = replay_limit
        self._viewers: list[Viewer] = []
        self._size = size
        self.exited = asyncio.Event()
        self.ending = False

    @property
    def viewer_count(self) -> int:
        return len(self._viewers)

    def record(self) -> dict:
        return {
            "id": self.id,
            # The pty child's process id: the backend links a continued or resumed session to its Live
            # entry by finding this pid among the Live entry's ancestors.
            "pid": self.handle.pid,
            "target_id": self.target.target_id,
            "label": self.target.label,
            "cwd": self.target.path,
            "guard_root": self.target.guard_root,
            "started_at": self.started_at,
            "started_by": self.started_by,
            "viewers": self.viewer_count,
            "status": self.status,
            "exit_code": self.exit_code,
            "ended_at": self.ended_at,
        }

    def attach(self) -> Viewer:
        viewer = Viewer(self, bytes(self._buffer))
        self._viewers.append(viewer)
        if self.status == STATUS_EXITED:
            viewer.queue.put_nowait(ExitEvent(self.exit_code, self.ended_at or ""))
        return viewer

    def detach(self, viewer: Viewer) -> None:
        if viewer in self._viewers:
            self._viewers.remove(viewer)

    def on_output(self, chunk: bytes) -> None:
        self._buffer += chunk
        overflow = len(self._buffer) - self._replay_limit
        if overflow > 0:
            del self._buffer[:overflow]
        for viewer in self._viewers:
            viewer.queue.put_nowait(chunk)

    def mark_exited(self, code: Optional[int], now: datetime) -> bool:
        """Record the exit once; returns False when the session was already marked."""
        if self.status == STATUS_EXITED:
            return False
        self.status = STATUS_EXITED
        self.exit_code = code
        self.ended_at_time = now
        self.ended_at = now.isoformat()
        self.exited.set()
        event = ExitEvent(code, self.ended_at)
        for viewer in self._viewers:
            viewer.queue.put_nowait(event)
        return True

    def write(self, data: str) -> None:
        if self.status != STATUS_RUNNING:
            return
        try:
            self.handle.write(data)
        except (EOFError, OSError):
            log.info("terminal.write_failed session=%s", self.id)

    def resize(self, cols: int, rows: int, *, force: bool = False) -> None:
        """Viewers resend their size whenever they are used, so an unchanged size is skipped unless
        `force`: a viewer's first resize always goes through, because it makes Claude redraw after
        the replay."""
        if self.status != STATUS_RUNNING or (not force and (cols, rows) == self._size):
            return
        try:
            self.handle.resize(cols, rows)
        except (EOFError, OSError):
            log.info("terminal.resize_failed session=%s", self.id)
            return
        self._size = (cols, rows)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _find_claude() -> Optional[str]:
    return shutil.which("claude")


def _session_env(environ: Mapping[str, str]) -> dict[str, str]:
    """The environment for a portal session, without the markers a running Claude Code session sets.

    When the app was started from inside a Claude Code session, those markers make every portal
    session a child of it, which turns transcript saving off and keeps it out of the Live list.
    User settings such as `CLAUDE_CODE_SUBAGENT_MODEL` are kept.
    """
    return {name: value for name, value in environ.items() if name.upper() not in PARENT_SESSION_MARKERS}


def _checked_mode(mode: str, resume_id: Optional[str]) -> Optional[str]:
    """The resume id to use, after refusing what cannot be a start. The id reaches a command line (through
    `cmd.exe` for a shim), so it must be a UUID and nothing else."""
    if mode not in START_MODES:
        raise BadStartError(f"unknown start mode {mode!r}")
    if resume_id is None:
        return None
    if mode != MODE_RESUME:
        raise BadStartError("a resume id only goes with the resume mode")
    try:
        return str(uuid.UUID(resume_id))
    except (ValueError, AttributeError, TypeError) as err:
        raise BadStartError("the resume id must be a session UUID") from err


def _mode_args(mode: str, resume_id: Optional[str], session_id: str) -> list[str]:
    """Claude's own flags for a start mode. Only a new session gets `--session-id`: Claude keeps the
    original id on `--continue` and `--resume` and refuses `--session-id` beside them."""
    if mode == MODE_CONTINUE:
        return ["--continue"]
    if mode == MODE_RESUME:
        return ["--resume", resume_id] if resume_id else ["--resume"]
    return ["--session-id", session_id]


class SessionManager:
    def __init__(
        self,
        backend: PtyBackend,
        killer: TreeKiller,
        ledger_dir: Path,
        *,
        clock: Callable[[], datetime] = _utc_now,
        find_claude: Callable[[], Optional[str]] = _find_claude,
        environ: Optional[Mapping[str, str]] = None,
        python: str = sys.executable,
        guard_script: Path = GUARD_SCRIPT,
        max_running: int = MAX_RUNNING_SESSIONS,
        replay_limit: int = REPLAY_BUFFER_BYTES,
        retention: timedelta = timedelta(seconds=EXITED_RETENTION_SECONDS),
        idle_exit: timedelta = timedelta(seconds=IDLE_EXIT_SECONDS),
        exit_grace: float = EXIT_GRACE_SECONDS,
        exit_key_pause: float = EXIT_KEY_PAUSE_SECONDS,
    ) -> None:
        self._backend = backend
        self._killer = killer
        self._terminals_dir = ledger_dir / TERMINALS_DIR_NAME
        self._clock = clock
        self._find_claude = find_claude
        self._environ = environ
        self._python = python
        self._guard_script = guard_script
        self._max_running = max_running
        self._replay_limit = replay_limit
        self._retention = retention
        self._idle_exit = idle_exit
        self._exit_grace = exit_grace
        self._exit_key_pause = exit_key_pause
        self._sessions: dict[str, Session] = {}
        self._empty_since: Optional[datetime] = clock()

    def list_sessions(self) -> list[dict]:
        self.purge_expired()
        return [s.record() for s in sorted(self._sessions.values(), key=lambda s: s.started_at)]

    def get(self, session_id: str) -> Session:
        session = self._sessions.get(session_id)
        if session is None:
            raise SessionNotFoundError(session_id)
        return session

    def has(self, session_id: str) -> bool:
        return session_id in self._sessions

    def start(
        self,
        target: SessionTarget,
        started_by: str,
        cols: int = DEFAULT_COLS,
        rows: int = DEFAULT_ROWS,
        mode: str = MODE_NEW,
        resume_id: Optional[str] = None,
    ) -> dict:
        resume_id = _checked_mode(mode, resume_id)
        self.purge_expired()
        running = sum(1 for s in self._sessions.values() if s.status == STATUS_RUNNING)
        if running >= self._max_running:
            raise SessionLimitError(f"{self._max_running} portal sessions already run")
        claude = self._find_claude()
        if claude is None:
            raise SpawnFailedError("`claude` was not found on PATH")

        session_id = str(uuid.uuid4())
        settings_file = self._write_settings(session_id)
        argv = self._argv(claude, session_id, settings_file, mode, resume_id)
        env = _session_env(os.environ if self._environ is None else self._environ)
        env[GUARD_ROOT_ENV] = target.guard_root
        try:
            handle = self._backend.spawn(argv, target.path, env, cols, rows)
        except Exception as err:  # the backend is a seam; any spawn failure is reported, not hidden
            settings_file.unlink(missing_ok=True)
            raise SpawnFailedError(f"could not start claude: {err}") from err

        session = Session(
            session_id,
            target,
            started_by,
            self._clock().isoformat(),
            handle,
            settings_file,
            self._replay_limit,
            (cols, rows),
        )
        self._sessions[session_id] = session
        self._empty_since = None
        self._start_reader(session)
        return session.record()

    async def end(self, session_id: str) -> dict:
        """Ask Claude to exit the way a user would, so it shuts down cleanly and its session is
        closed like any other. Kill the process tree only if it still runs after the grace period."""
        session = self.get(session_id)
        if session.status == STATUS_RUNNING:
            await self._ask_to_exit(session)
        if session.status == STATUS_RUNNING:
            log.info("terminal.exit_timeout session=%s action=kill_tree", session.id)
            self._killer.kill(session.handle.pid)
            session.mark_exited(session.handle.exitstatus, self._clock())
        return session.record()

    async def _ask_to_exit(self, session: Session) -> None:
        if not session.ending:  # a second end while the first waits only waits too
            session.ending = True
            for keys in EXIT_KEYS:
                session.write(keys)
                await asyncio.sleep(self._exit_key_pause)
        try:
            await asyncio.wait_for(session.exited.wait(), self._exit_grace)
        except asyncio.TimeoutError:
            return

    def attach(self, session_id: str) -> Viewer:
        return self.get(session_id).attach()

    def purge_expired(self) -> None:
        now = self._clock()
        expired = [
            s
            for s in self._sessions.values()
            if s.ended_at_time is not None and now - s.ended_at_time >= self._retention
        ]
        for session in expired:
            session.settings_file.unlink(missing_ok=True)
            del self._sessions[session.id]
        if expired and not self._sessions:
            self._empty_since = now

    def idle_expired(self) -> bool:
        """True once no session has existed for the idle period, so the host should exit."""
        self.purge_expired()
        return self._empty_since is not None and self._clock() - self._empty_since >= self._idle_exit

    async def end_all(self) -> None:
        running = [s.id for s in self._sessions.values() if s.status == STATUS_RUNNING]
        await asyncio.gather(*(self.end(session_id) for session_id in running))
        for session in self._sessions.values():
            session.settings_file.unlink(missing_ok=True)

    def _argv(
        self, claude: str, session_id: str, settings_file: Path, mode: str, resume_id: Optional[str]
    ) -> list[str]:
        argv = [claude, *_mode_args(mode, resume_id, session_id), "--settings", str(settings_file)]
        if Path(claude).suffix.lower() in SHELL_SCRIPT_SUFFIXES:
            return ["cmd.exe", "/c", *argv]
        return argv

    def _write_settings(self, session_id: str) -> Path:
        self._terminals_dir.mkdir(parents=True, exist_ok=True)
        command = f'"{self._python}" -I "{self._guard_script}"'
        settings = {
            "hooks": {
                "PreToolUse": [
                    {"matcher": GUARD_MATCHER, "hooks": [{"type": "command", "command": command}]}
                ]
            }
        }
        path = self._terminals_dir / f"{session_id}.settings.json"
        path.write_text(json.dumps(settings, indent=2), encoding="utf-8")
        return path

    def _start_reader(self, session: Session) -> None:
        loop = asyncio.get_running_loop()

        def read_loop() -> None:
            while True:
                try:
                    data = session.handle.read()
                except (EOFError, OSError):
                    break
                chunk = data.encode("utf-8") if isinstance(data, str) else data
                try:
                    if chunk:
                        loop.call_soon_threadsafe(session.on_output, chunk)
                except RuntimeError:  # the loop is closed: the host is shutting down
                    return
            try:
                loop.call_soon_threadsafe(self._on_process_exit, session)
            except RuntimeError:
                return

        threading.Thread(target=read_loop, name=f"pty-{session.id[:8]}", daemon=True).start()

    def _on_process_exit(self, session: Session) -> None:
        session.mark_exited(session.handle.exitstatus, self._clock())
