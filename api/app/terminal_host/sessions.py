"""Portal sessions: one Claude Agent SDK client per session, its messages fanned out to viewers.

All state lives on the event loop that created the manager, so there are no thread locks. A background
task per session reads the client's messages, keeps the Claude session id (it changes on `/clear`),
keeps the events of the current turn for replay, and hands each message to the attached viewers.
Logs carry the operation, the ids, the result and the timing, never message text, tool input or answers.
"""

from __future__ import annotations

import asyncio
import json
import logging
import subprocess
import sys
import time
import uuid
from collections import OrderedDict
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Mapping, MutableMapping, Optional

from claude_agent_sdk import (
    AssistantMessage,
    CanUseTool,
    ClaudeAgentOptions,
    ClaudeSDKClient,
    ClaudeSDKError,
    ConversationResetMessage,
    PermissionMode,
    ResultMessage,
    SystemMessage,
    ToolUseBlock,
    TaskNotificationMessage,
    TaskProgressMessage,
    TaskStartedMessage,
    TaskUpdatedMessage,
)

from app.core.log_context import log_event
from app.core.terminal_host import (
    ALLOW_BYPASS_FLAG,
    EXIT_GRACE_SECONDS,
    EXITED_RETENTION_SECONDS,
    IDLE_EXIT_SECONDS,
    MAX_RUNNING_SESSIONS,
    MODE_NEW,
    MODE_RESUME,
    START_MODES,
    TASK_OUTPUT_MAX_BYTES,
    TERMINALS_DIR_NAME,
    checked_base_commit,
)
from app.infra.terminal_host_client import pid_is_alive
from app.terminal_host.tasks import STATE_RUNNING, STATE_WAITING, TaskBook
from app.terminal_host.tree_killer import TreeKiller

log = logging.getLogger(__name__)

GUARD_SCRIPT = Path(__file__).resolve().parents[1] / "terminal_guard.py"
GUARD_MATCHER = "Read|Edit|Write|MultiEdit|NotebookEdit|Glob|Grep|Bash|PowerShell"
GUARD_ROOT_ENV = "LEDGER_TERMINAL_ROOT"
PORTAL_SESSION_ENV = "LEDGER_PORTAL_SESSION"
SETTING_SOURCES = ["user", "project", "local"]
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
        "LEDGER_PARENT_SESSION",
    }
)
STATUS_RUNNING = "running"
STATUS_EXITED = "exited"
STATE_IDLE = "idle"
STATE_BUSY = "busy"
STATE_EXITED = "exited"
INIT_SUBTYPE = "init"
SYNTHETIC_MODEL = "<synthetic>"  # the model the SDK puts on messages it makes itself, not a real reply
DEFAULT_PERMISSION_MODE = "default"
ENDED_BY_USER = "user"
ENDED_BY_CRASH = "crash"
CRASH_SUMMARY_MAX = 80  # characters of a Bash command kept as the crashed tool's summary
BASH_TOOL = "Bash"
RECENT_MESSAGE_IDS = 50  # accepted `send` ids kept per session, so a retried message is not delivered twice


class SessionLimitError(Exception):
    """As many sessions run as the start request allows."""


class BadStartError(Exception):
    """The start mode or resume id is not one the host accepts."""


class SessionNotFoundError(Exception):
    """No session has that id."""


class SpawnFailedError(Exception):
    """The Claude process could not be started."""


class SessionEndedError(Exception):
    """The session no longer runs, so it cannot take input."""


class InputFailedError(Exception):
    """The SDK client refused an input (send, set_mode or end_task)."""


class FolderMissingError(Exception):
    """The session's folder was removed, so the session takes no input. The message is the folder's base name."""


class TaskNotFoundError(Exception):
    """The session's task list has no task with that id."""


class TaskNotActiveError(Exception):
    """The task is not running or waiting, so it cannot be ended."""


@dataclass(frozen=True)
class SessionTarget:
    """A start target the backend already resolved; the host never sees a user-supplied path."""

    target_id: str
    path: str
    guard_root: str
    label: str
    # The worktree's name, decided by the backend at start; None for a project or an older backend.
    worktree: Optional[str] = None


@dataclass(frozen=True)
class ExitEvent:
    code: Optional[int]
    ended_at: str
    ended_by: Optional[str] = None
    crash_tool: Optional[dict[str, str]] = None


# What a viewer's queue carries: a ready-to-send JSON frame, or the final exit.
Frame = dict[str, Any]
SdkClient = Any  # a ClaudeSDKClient, or a fake with the same connect/query/receive_messages/... calls
ClientFactory = Callable[[ClaudeAgentOptions], SdkClient]


class Viewer:
    """One attached client: the frames to send first (status, then the current turn), then a live queue."""

    def __init__(self, session: "Session", initial: list[Frame]) -> None:
        self.initial = initial
        self.queue: asyncio.Queue[Frame | ExitEvent] = asyncio.Queue()
        self.session = session

    def close(self) -> None:
        self.session.detach(self)


def message_to_dict(message: object) -> dict[str, Any]:
    """The SDK message as plain data plus a `kind` naming its class."""
    return {"kind": type(message).__name__, **asdict(message)}  # type: ignore[call-overload]


def json_safe(value: Any) -> Any:
    """Round-trip through JSON so an event holds only JSON types; anything else becomes its string."""
    return json.loads(json.dumps(value, default=str))


def _elapsed_ms(started: float) -> int:
    return int((time.monotonic() - started) * 1000)


def _log_registry(session: "Session", result: str, level: int = logging.INFO, err: Optional[Exception] = None) -> None:
    """One line for what clearing a session's registry file found; the error's type only, its text can hold a path."""
    attributes: dict[str, Any] = {"session": session.id, "result": result}
    if err is not None:
        attributes["error_type"] = type(err).__name__
    log_event(log, level, "terminal.registry_cleanup", "A session's registry file was checked", **attributes)


class Session:
    def __init__(
        self,
        portal_id: str,
        target: SessionTarget,
        started_by: str,
        started_at: str,
        settings_file: Path,
        claude_session_id: Optional[str],
        base_commit: Optional[str] = None,
    ) -> None:
        self.id = portal_id
        self.target = target
        self.started_by = started_by
        self.started_at = started_at
        self.settings_file = settings_file
        self.claude_session_id = claude_session_id
        # The folder's HEAD when the session started, the baseline of the Changes tab; None when unknown.
        self.base_commit = base_commit
        self.client: SdkClient = None
        self.pid: Optional[int] = None
        self.reader: Optional[asyncio.Task] = None
        # The hook point for the permission callback (task 4.4): `SessionManager` fills it from its
        # `can_use_tool_factory` before the client is built, and passes it to the SDK as `can_use_tool`.
        self.can_use_tool: Optional[CanUseTool] = None
        # Withdraws the permission requests this session holds open at the backend. The broker that builds
        # `can_use_tool` replaces it; stop, end and death call it.
        self.cancel_decisions: Callable[[], None] = lambda: None
        self.status = STATUS_RUNNING
        self.state = STATE_IDLE
        self.permission_mode: Optional[str] = None
        self.model: Optional[str] = None
        self.slash_commands: list[str] = []
        self.exit_code: Optional[int] = None
        self.ended_at: Optional[str] = None
        self.ended_at_time: Optional[datetime] = None
        self.ended_by: Optional[str] = None  # "user", "crash", or None for a clean exit on its own
        # True once the session's folder is gone. Latched while the process runs (it keeps the deleted
        # directory as its working directory); re-read on each check once the session has exited.
        self.folder_missing = False
        self.crash_tool: Optional[dict[str, str]] = None  # the tool running at a crash: {tool_use_id, name, summary}
        self.exited = asyncio.Event()
        self.ending = False
        self._seq = 0
        self._turn_events: list[Frame] = []
        self._awaiting_reset_id = False
        self._viewers: list[Viewer] = []
        self.task_book = TaskBook()
        self._recent_message_ids: OrderedDict[str, None] = OrderedDict()
        self._in_flight: dict[str, asyncio.Future[None]] = {}

    @property
    def viewer_count(self) -> int:
        return len(self._viewers)

    @property
    def task_count(self) -> int:
        """Listed tasks still running or waiting and not marked Unfinished; 0 once the session has ended."""
        if self.status != STATUS_RUNNING:
            return 0
        tasks, _omitted = self.task_book.snapshot()
        return sum(1 for task in tasks if task["state"] in (STATE_RUNNING, STATE_WAITING) and not task["unfinished"])

    def record(self) -> dict:
        return {
            "id": self.id,
            "claude_session_id": self.claude_session_id,
            "target_id": self.target.target_id,
            "label": self.target.label,
            "cwd": self.target.path,
            "guard_root": self.target.guard_root,
            "started_at": self.started_at,
            "started_by": self.started_by,
            "viewers": self.viewer_count,
            "status": self.status,
            "state": self.state,
            "permission_mode": self.permission_mode,
            "model": self.model,
            "task_count": self.task_count,
            "worktree": self.target.worktree,
            "base_commit": self.base_commit,
            "exit_code": self.exit_code,
            "ended_at": self.ended_at,
            "ended_by": self.ended_by,
            "crash_tool": self.crash_tool,
            "folder_missing": self.folder_missing,
        }

    def status_frame(self) -> Frame:
        return {
            "type": "status",
            "state": self.state,
            "claude_session_id": self.claude_session_id,
            "permission_mode": self.permission_mode,
            "model": self.model,
            "worktree": self.target.worktree,
            "slash_commands": list(self.slash_commands),
            "ended_by": self.ended_by,
            "crash_tool": self.crash_tool,
            "folder_missing": self.folder_missing,
        }

    def check_folder(self) -> bool:
        """Read whether the folder is gone; returns True when the flag changed. A running session latches the
        flag once true. On the change to true the running and waiting tasks become Unfinished, and viewers get
        the new status and task list."""
        if self.status == STATUS_RUNNING and self.folder_missing:
            return False
        missing = not Path(self.target.path).is_dir()
        if missing == self.folder_missing:
            return False
        self.folder_missing = missing
        self._broadcast(self.status_frame())
        if missing and self.task_book.mark_unfinished():
            self._broadcast(self.tasks_frame())
        return True

    def _refuse_when_folder_missing(self) -> None:
        self.check_folder()  # a busy session sends no heartbeat, so a removed folder is noticed at the input
        if self.status == STATUS_RUNNING and self.folder_missing:
            raise FolderMissingError(Path(self.target.path).name)

    def tasks_frame(self) -> Frame:
        tasks, omitted = self.task_book.snapshot()
        return {"type": "tasks", "tasks": tasks, "omitted": omitted}

    def attach(self) -> Viewer:
        self.check_folder()
        initial = [self.status_frame(), self.tasks_frame(), *self._turn_events]
        viewer = Viewer(self, initial)
        self._viewers.append(viewer)
        if self.status == STATUS_EXITED:
            viewer.queue.put_nowait(self._exit_event())
        return viewer

    def detach(self, viewer: Viewer) -> None:
        if viewer in self._viewers:
            self._viewers.remove(viewer)

    def _broadcast(self, frame: Frame) -> None:
        for viewer in self._viewers:
            viewer.queue.put_nowait(frame)

    def _set_state(self, state: str) -> None:
        if state != self.state:
            self.state = state
            self._broadcast(self.status_frame())

    def on_message(self, message: object) -> None:
        """Record one SDK message: track the ids and state, keep it for replay, send it to the viewers."""
        if isinstance(message, ConversationResetMessage):
            self._turn_events = []  # the conversation is gone, so is its replay
            self._awaiting_reset_id = True
        self._emit_event(message)
        if isinstance(message, SystemMessage) and message.subtype == INIT_SUBTYPE:
            self._on_init(message.data)
        if isinstance(message, AssistantMessage) and not message.parent_tool_use_id and message.model != SYNTHETIC_MODEL:
            # A subagent's reply (it has a parent tool call) or an SDK-made message must not rename the session.
            self._on_model(message.model)
        self._observe_session_id(getattr(message, "session_id", None))
        if self._track_tasks(message):
            self._broadcast(self.tasks_frame())
        if isinstance(message, ResultMessage):
            self._turn_events = []  # replay holds only the events since the last result
            self._set_state(STATE_IDLE)

    def _track_tasks(self, message: object) -> bool:
        """Feed the task book; True when the task list a viewer sees changed."""
        book = self.task_book
        if isinstance(message, TaskStartedMessage):
            return book.on_started(message)
        if isinstance(message, TaskProgressMessage):
            return book.on_progress(message)
        if isinstance(message, TaskNotificationMessage):
            return book.on_ended(message)
        if isinstance(message, TaskUpdatedMessage):
            return book.on_updated(message)
        if isinstance(message, AssistantMessage):
            for block in message.content:
                if isinstance(block, ToolUseBlock):
                    book.remember_tool_use(block.id, block.name, block.input)
        return False

    def _emit_event(self, message: object) -> None:
        self._seq += 1
        frame = {"type": "event", "seq": self._seq, "message": json_safe(message_to_dict(message))}
        self._turn_events.append(frame)
        self._broadcast(frame)

    def apply_server_info(self, info: Optional[Mapping[str, Any]]) -> None:
        """Fill the status from the CLI's initialize answer, which arrives before the first turn (the init
        message only follows the first query). Without a mode in it the session is in the default mode."""
        commands = info.get("commands") if info else None
        names = []
        for command in commands if isinstance(commands, list) else []:
            name = command.get("name") if isinstance(command, Mapping) else command
            if isinstance(name, str) and name:
                names.append(name.removeprefix("/"))
        self.slash_commands = names
        mode = info.get("current_permission_mode") if info else None
        self.permission_mode = mode if isinstance(mode, str) else (self.permission_mode or DEFAULT_PERMISSION_MODE)
        self._broadcast(self.status_frame())

    def _on_init(self, data: Mapping[str, Any]) -> None:
        commands = data.get("slash_commands")
        self.slash_commands = [c for c in commands if isinstance(c, str)] if isinstance(commands, list) else []
        mode = data.get("permissionMode")
        if isinstance(mode, str):
            self.permission_mode = mode
        self._on_model(data.get("model"))
        self._observe_session_id(data.get("session_id"))
        self._broadcast(self.status_frame())

    def _on_model(self, model: object) -> None:
        """Take the model name from the init data or a reply, and send a status frame only when it changed.

        Checked against claude-agent-sdk 0.2.190 in `api/.venv` (no real session run): the model is in
        `SystemInitData.model` (the init message, which the CLI sends at the start of each turn, so only
        after the first query) and in `AssistantMessage.model` (every reply). The `get_server_info()`
        answer is an untyped dict that the SDK documents as commands, output styles and capabilities,
        with no model, and `apply_server_info` reads none. So no source names the model before the
        first reply, and `model` stays None until then, which the spec allows.
        """
        if not isinstance(model, str) or not model or model == self.model:
            return
        self.model = model
        self._broadcast(self.status_frame())

    def _observe_session_id(self, claude_session_id: object) -> None:
        if not isinstance(claude_session_id, str) or not claude_session_id:
            return
        if claude_session_id == self.claude_session_id:
            return
        reset = self._awaiting_reset_id
        self._awaiting_reset_id = False
        self.claude_session_id = claude_session_id
        if reset:
            log_event(
                log, logging.INFO, "terminal.cleared", "The conversation was cleared",
                session=self.id, claude_session=claude_session_id,
            )
            self._broadcast({"type": "cleared", "claude_session_id": claude_session_id})
        self._broadcast(self.status_frame())

    def mark_exited(self, code: Optional[int], now: datetime) -> bool:
        """Record the exit once; returns False when the session was already marked."""
        if self.status == STATUS_EXITED:
            return False
        self.check_folder()  # while still running, so a removed folder is latched and its tasks marked
        self.status = STATUS_EXITED
        self.state = STATE_EXITED
        self.cancel_decisions()
        self.exit_code = code
        self.ended_by = ENDED_BY_USER if self.ending else (ENDED_BY_CRASH if code else None)
        if self.ended_by == ENDED_BY_CRASH:
            self.crash_tool = self._running_tool()
        self.ended_at_time = now
        self.ended_at = now.isoformat()
        self.exited.set()
        self._broadcast(self.status_frame())
        if self.task_book.mark_unfinished():
            self._broadcast(self.tasks_frame())
        event = self._exit_event()
        for viewer in self._viewers:
            viewer.queue.put_nowait(event)
        return True

    def _exit_event(self) -> ExitEvent:
        return ExitEvent(self.exit_code, self.ended_at or "", self.ended_by, self.crash_tool)

    def _running_tool(self) -> Optional[dict[str, str]]:
        """The last main-conversation tool call of the current turn that has no result yet, or None. The summary is the Bash
        command cut to `CRASH_SUMMARY_MAX` characters, else the tool name; it is never logged."""
        pending: dict[str, dict[str, Any]] = {}  # tool call id -> its block, in call order
        for frame in self._turn_events:
            if frame["message"].get("parent_tool_use_id"):
                continue  # a sub-agent's inner call: the banner names the main conversation's tool
            content = frame["message"].get("content")
            for block in content if isinstance(content, list) else []:
                if not isinstance(block, dict):
                    continue
                if "tool_use_id" in block:  # a tool result
                    pending.pop(block["tool_use_id"], None)
                elif "name" in block and "id" in block:  # a tool call
                    pending[block["id"]] = block
        if not pending:
            return None
        running = list(pending.values())[-1]
        tool_input = running.get("input")
        command = tool_input.get("command") if isinstance(tool_input, dict) else None
        summary = command[:CRASH_SUMMARY_MAX] if running["name"] == BASH_TOOL and isinstance(command, str) else running["name"]
        return {"tool_use_id": running["id"], "name": running["name"], "summary": summary}

    def _require_running(self) -> None:
        if self.status != STATUS_RUNNING:
            raise SessionEndedError(self.id)

    async def send(self, text: str, message_id: Optional[str] = None) -> None:
        """Pass a message to Claude. A `message_id` already accepted (one of the last `RECENT_MESSAGE_IDS`)
        returns without calling the SDK, so a retry is idempotent. A retry that arrives while the first send of
        that id is still running waits for it and shares its outcome (returns, or raises the same error) instead
        of calling the SDK again; a failed id is forgotten, so a later retry sends. A send without an id is
        never deduplicated. Raises `SessionEndedError`, `FolderMissingError` or `InputFailedError`."""
        if message_id is None:
            self._refuse_when_folder_missing()
            await self._deliver(text)
            return
        if message_id in self._recent_message_ids:
            return  # already delivered: ack the retry even if the folder has since gone
        in_flight = self._in_flight.get(message_id)
        if in_flight is not None:
            # shield: a cancelled retry must not cancel the first send's shared result
            await asyncio.shield(in_flight)
            return
        self._refuse_when_folder_missing()
        outcome: asyncio.Future[None] = asyncio.get_running_loop().create_future()
        self._in_flight[message_id] = outcome
        try:
            await self._deliver(text)
        except BaseException as err:
            known = isinstance(err, (InputFailedError, SessionEndedError))
            outcome.set_exception(err if known else InputFailedError("the send was interrupted"))
            outcome.exception()  # mark it read, so a send nobody retried logs no "never retrieved" warning
            raise
        else:
            self._remember_message_id(message_id)
            outcome.set_result(None)
        finally:
            del self._in_flight[message_id]

    async def _deliver(self, text: str) -> None:
        self._require_running()
        started = time.monotonic()
        try:
            await self.client.query(text)
        except (ClaudeSDKError, OSError) as err:
            self._log_input("send", "failed", started)
            raise InputFailedError(str(err)) from err
        self._set_state(STATE_BUSY)
        self._log_input("send", "ok", started)

    def _remember_message_id(self, message_id: str) -> None:
        self._recent_message_ids[message_id] = None
        while len(self._recent_message_ids) > RECENT_MESSAGE_IDS:
            self._recent_message_ids.popitem(last=False)

    async def set_mode(self, mode: PermissionMode) -> None:
        self._require_running()
        self._refuse_when_folder_missing()
        started = time.monotonic()
        try:
            await self.client.set_permission_mode(mode)
        except (ClaudeSDKError, OSError) as err:
            self._log_input("set_mode", "failed", started)
            raise InputFailedError(str(err)) from err
        self.permission_mode = mode
        self._broadcast(self.status_frame())
        self._log_input("set_mode", "ok", started)

    async def end_task(self, task_id: str) -> None:
        """Ask the SDK to stop a running or waiting task. The list changes only when the SDK reports the end."""
        self._require_running()
        self._refuse_when_folder_missing()
        task = self.task_book.find(task_id)
        if task is None:
            raise TaskNotFoundError(task_id)
        if task["state"] not in (STATE_RUNNING, STATE_WAITING) or task["unfinished"]:
            raise TaskNotActiveError(task_id)
        started = time.monotonic()
        try:
            await self.client.stop_task(task_id)
        except (ClaudeSDKError, OSError) as err:
            self._log_input("end_task", "failed", started, task=task_id)
            raise InputFailedError(str(err)) from err
        self._log_input("end_task", "ok", started, task=task_id)

    async def task_output(self, task_id: str) -> dict[str, Any]:
        """A listed task's output as `{text, truncated, source}`: the newest part of its output file when that
        gives text, else its progress lines. Only the path the SDK reported for that task is ever opened."""
        task = self.task_book.find(task_id)
        if task is None:
            raise TaskNotFoundError(task_id)
        started = time.monotonic()
        output = None
        if task["output_file"]:
            output = await asyncio.to_thread(_read_tail, Path(task["output_file"]), TASK_OUTPUT_MAX_BYTES)
        if output is not None and output[0].strip():
            text, truncated = output
            source = "file"
        else:
            text, truncated, source = "\n".join(self.task_book.progress_lines(task_id)), False, "progress"
        log_event(
            log, logging.INFO, "terminal.task_output", "A task's output was read",
            session=self.id, claude_session=self.claude_session_id, task=task_id, source=source,
            truncated=truncated, duration_ms=_elapsed_ms(started),
        )
        return {"text": text, "truncated": truncated, "source": source}

    def _log_input(self, op: str, result: str, started: float, **ids: str) -> None:
        sent = result == "ok"
        log_event(
            log, logging.INFO if sent else logging.WARNING, "terminal.input",
            "Input was sent to the session" if sent else "Input could not be sent to the session",
            op=op, session=self.id, claude_session=self.claude_session_id, result=result,
            duration_ms=_elapsed_ms(started), **ids,
        )


def _read_tail(path: Path, max_bytes: int) -> Optional[tuple[str, bool]]:
    """The newest `max_bytes` of a file as text and whether older bytes were cut; None when it cannot be read."""
    try:
        with path.open("rb") as handle:
            size = handle.seek(0, 2)
            truncated = size > max_bytes
            handle.seek(max(0, size - max_bytes))
            data = handle.read(max_bytes)
    except OSError:
        return None
    if truncated:
        data = data.lstrip(bytes(range(0x80, 0xC0)))  # drop the rest of a character the cut split
    return data.decode("utf-8", errors="replace"), truncated


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def scrub_parent_session_markers(environ: MutableMapping[str, str]) -> None:
    """Drop the markers a running Claude Code session sets from `environ`.

    When the app was started from inside a Claude Code session, those markers make every portal
    session a child of it, which turns transcript saving off and keeps it out of the Live list. The
    SDK inherits the host's environment, so the host scrubs its own once at startup. User settings such
    as `CLAUDE_CODE_SUBAGENT_MODEL` are kept.
    """
    for name in [n for n in environ if n.upper() in PARENT_SESSION_MARKERS]:
        del environ[name]


def _checked_mode(mode: str, resume_id: Optional[str]) -> Optional[str]:
    """The resume id to use, after refusing what cannot be a start."""
    if mode not in START_MODES:
        raise BadStartError(f"unknown start mode {mode!r}")
    if mode == MODE_NEW:
        if resume_id is not None:
            raise BadStartError("a resume id only goes with the resume mode")
        return None
    try:
        return str(uuid.UUID(resume_id))  # type: ignore[arg-type]
    except (ValueError, AttributeError, TypeError) as err:
        raise BadStartError("the resume mode needs a session UUID as its resume id") from err


def _client_pid(client: SdkClient) -> Optional[int]:
    """The Claude process id, read from the SDK's transport (the SDK has no public way to get it)."""
    process = getattr(getattr(client, "_transport", None), "_process", None)
    pid = getattr(process, "pid", None)
    return pid if isinstance(pid, int) else None


class SessionManager:
    def __init__(
        self,
        killer: TreeKiller,
        ledger_dir: Path,
        *,
        client_factory: ClientFactory = ClaudeSDKClient,
        clock: Callable[[], datetime] = _utc_now,
        python: str = sys.executable,
        guard_script: Path = GUARD_SCRIPT,
        max_running: int = MAX_RUNNING_SESSIONS,
        retention: timedelta = timedelta(seconds=EXITED_RETENTION_SECONDS),
        idle_exit: timedelta = timedelta(seconds=IDLE_EXIT_SECONDS),
        exit_grace: float = EXIT_GRACE_SECONDS,
        pid_of: Callable[[SdkClient], Optional[int]] = _client_pid,
        can_use_tool_factory: Optional[Callable[[Session], CanUseTool]] = None,
        registry_dir: Optional[Path] = None,
        pid_alive: Callable[[int], bool] = pid_is_alive,
    ) -> None:
        self._killer = killer
        self._terminals_dir = ledger_dir / TERMINALS_DIR_NAME
        self._client_factory = client_factory
        self._clock = clock
        self._python = python
        self._guard_script = guard_script
        self._default_max_running = max_running
        self._retention = retention
        self._idle_exit = idle_exit
        self._exit_grace = exit_grace
        self._pid_of = pid_of
        self._can_use_tool_factory = can_use_tool_factory
        # Claude Code's live-session registry (`<pid>.json` files). None leaves it alone, so only the host
        # process, which passes the real folder, ever touches it.
        self._registry_dir = registry_dir
        self._pid_alive = pid_alive
        self._sessions: dict[str, Session] = {}
        self._start_lock = asyncio.Lock()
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

    async def start(
        self,
        target: SessionTarget,
        started_by: str,
        mode: str = MODE_NEW,
        resume_id: Optional[str] = None,
        max_running: Optional[int] = None,
        permission_mode: Optional[str] = None,
        base_commit: Optional[str] = None,
    ) -> dict:
        """Start a session: a new one, or `resume_id` resumed (same id, same transcript, no fork), in
        `permission_mode` (omitted means the default mode).

        The limit check and the insert happen under one lock, so two starts cannot both pass the check.
        """
        began = time.monotonic()
        resume_id = _checked_mode(mode, resume_id)
        limit = self._default_max_running if max_running is None else max_running
        async with self._start_lock:
            self.purge_expired()
            running = sum(1 for s in self._sessions.values() if s.status == STATUS_RUNNING)
            if running >= limit:
                log_event(
                    log, logging.INFO, "terminal.start_refused", "A session was not started: the limit is reached",
                    result="limit", running=running, limit=limit,
                )
                raise SessionLimitError(f"{limit} portal sessions already run")
            session = await self._launch(
                target, started_by, resume_id, permission_mode or DEFAULT_PERMISSION_MODE, checked_base_commit(base_commit)
            )
            self._sessions[session.id] = session
            self._empty_since = None
        log_event(
            log, logging.INFO, "terminal.session_started", "A session was started",
            session=session.id, claude_session=session.claude_session_id, mode=mode, result="ok",
            duration_ms=_elapsed_ms(began),
        )
        return session.record()

    async def _launch(
        self, target: SessionTarget, started_by: str, resume_id: Optional[str],
        permission_mode: str = DEFAULT_PERMISSION_MODE, base_commit: Optional[str] = None,
    ) -> Session:
        portal_id = str(uuid.uuid4())
        settings_file = self._write_settings(portal_id)
        session = Session(portal_id, target, started_by, self._clock().isoformat(), settings_file, resume_id, base_commit)
        session.permission_mode = permission_mode
        if self._can_use_tool_factory is not None:
            session.can_use_tool = self._can_use_tool_factory(session)
        options = ClaudeAgentOptions(
            cwd=target.path,
            setting_sources=list(SETTING_SOURCES),  # type: ignore[arg-type]
            settings=str(settings_file),
            resume=resume_id,
            fork_session=False,
            env={PORTAL_SESSION_ENV: "1", GUARD_ROOT_ENV: target.guard_root},
            can_use_tool=session.can_use_tool,
            permission_mode=permission_mode,  # type: ignore[arg-type]
            extra_args={ALLOW_BYPASS_FLAG: None},
        )
        try:
            client = self._client_factory(options)
            await client.connect()
        except (ClaudeSDKError, OSError) as err:  # CLI missing or refused to start
            settings_file.unlink(missing_ok=True)
            log_event(
                log, logging.WARNING, "terminal.spawn_failed", "Claude could not be started",
                session=portal_id, error_type=type(err).__name__,
            )
            raise SpawnFailedError(f"could not start claude: {err}") from err
        session.client = client
        session.pid = self._pid_of(client)
        await self._read_server_info(session)
        session.reader = asyncio.create_task(self._read_messages(session), name=f"sdk-{portal_id[:8]}")
        return session

    async def _read_server_info(self, session: Session) -> None:
        """Show the slash commands and mode before the first turn. A failure only leaves them empty."""
        try:
            info = await session.client.get_server_info()
        except (ClaudeSDKError, OSError) as err:
            log_event(
                log, logging.WARNING, "terminal.server_info_failed", "The session's server info could not be read",
                session=session.id, error_type=type(err).__name__,
            )
            info = None
        session.apply_server_info(info)

    async def _read_messages(self, session: Session) -> None:
        code: Optional[int] = 0
        try:
            async for message in session.client.receive_messages():
                session.on_message(message)
        except (ClaudeSDKError, OSError) as err:
            code = getattr(err, "exit_code", None) or 1
            log_event(
                log, logging.WARNING, "terminal.process_error", "The Claude process ended with an error",
                session=session.id, claude_session=session.claude_session_id, exit_code=code,
            )
        if session.ending:
            code = 0
        if session.mark_exited(code, self._clock()) and code:
            self._remove_stale_registry_file(session)  # the process died without cleaning up after itself

    async def end(self, session_id: str) -> dict:
        """Interrupt, then disconnect the client; stop its process tree if it still runs after the grace."""
        session = self.get(session_id)
        began = time.monotonic()
        if session.status == STATUS_RUNNING and not session.ending:  # a second end only waits
            session.ending = True
            await self._shut_down(session)
        elif session.status == STATUS_RUNNING:
            await self._wait_exited(session)
        log_event(
            log, logging.INFO, "terminal.session_ended", "A session was ended",
            session=session.id, claude_session=session.claude_session_id, result=session.status,
            duration_ms=_elapsed_ms(began),
        )
        return session.record()

    async def _shut_down(self, session: Session) -> None:
        for step in (session.client.interrupt, session.client.disconnect):
            try:
                await asyncio.wait_for(step(), self._exit_grace)
            except (asyncio.TimeoutError, ClaudeSDKError, OSError) as err:
                log_event(
                    log, logging.WARNING, "terminal.end_step_failed", "A step of ending the session failed",
                    session=session.id, step=step.__name__, error_type=type(err).__name__,
                )
        if not await self._wait_exited(session):
            log_event(
                log, logging.WARNING, "terminal.exit_timeout", "Claude did not exit in time, so its process tree is killed",
                session=session.id, action="kill_tree",
            )
            if session.pid is not None:
                await self._kill_tree(session)
            if session.reader is not None:
                session.reader.cancel()
            session.mark_exited(None, self._clock())
            self._remove_stale_registry_file(session)

    async def _kill_tree(self, session: Session) -> None:
        """Stop the process and its children. A tree that will not stop is logged and does not block."""
        try:
            await asyncio.to_thread(self._killer.kill, session.pid)
        except (OSError, subprocess.SubprocessError) as err:
            log_event(
                log, logging.WARNING, "terminal.kill_failed", "The session's process tree could not be killed",
                session=session.id, pid=session.pid, error_type=type(err).__name__,
            )

    def _remove_stale_registry_file(self, session: Session) -> None:
        """Delete `<pid>.json` of the dead process, only when its `pid` field is that pid and no such process runs."""
        if self._registry_dir is None or session.pid is None:
            return
        path = self._registry_dir / f"{session.pid}.json"
        try:
            registered = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return
        except (OSError, ValueError) as err:
            _log_registry(session, "unreadable", logging.WARNING, err)
            return
        if not isinstance(registered, dict) or registered.get("pid") != session.pid:
            _log_registry(session, "other_pid")
            return
        if self._pid_alive(session.pid):
            _log_registry(session, "pid_alive")
            return
        try:
            path.unlink(missing_ok=True)
        except OSError as err:
            _log_registry(session, "remove_failed", logging.WARNING, err)
            return
        _log_registry(session, "removed")

    async def _wait_exited(self, session: Session) -> bool:
        try:
            await asyncio.wait_for(session.exited.wait(), self._exit_grace)
        except asyncio.TimeoutError:
            return False
        return True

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

    def _write_settings(self, portal_id: str) -> Path:
        self._terminals_dir.mkdir(parents=True, exist_ok=True)
        command = f'"{self._python}" -I "{self._guard_script}"'
        settings = {
            "hooks": {
                "PreToolUse": [
                    {"matcher": GUARD_MATCHER, "hooks": [{"type": "command", "command": command}]}
                ]
            }
        }
        path = self._terminals_dir / f"{portal_id}.settings.json"
        path.write_text(json.dumps(settings, indent=2), encoding="utf-8")
        return path
