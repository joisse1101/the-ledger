"""The host's loopback WebSocket server: a control channel and one attach channel per session.

Every connection must carry the secret from `terminal-host.json`; anything else gets a 403 before the
WebSocket handshake finishes.
"""

from __future__ import annotations

import asyncio
import hmac
import json
import logging
import os
import re
import secrets
import time
from dataclasses import dataclass
from http import HTTPStatus
from pathlib import Path
from typing import Callable, Optional

from websockets.asyncio.server import Server, ServerConnection, serve
from websockets.exceptions import ConnectionClosed
from websockets.http11 import Request, Response

from app.core import log_context
from app.core.terminal_host import (
    ATTACH_PATH_PREFIX,
    ATTACH_PATH_SUFFIX,
    BASE_COMMIT_FIELD,
    CONTROL_PATH,
    ERROR_BAD_REQUEST,
    ERROR_LIMIT,
    ERROR_NOT_FOUND,
    ERROR_SPAWN_FAILED,
    HOST_FILE_NAME,
    HOST_PROTOCOL,
    LOOPBACK,
    MAX_MAX_RUNNING,
    MAX_MESSAGE_BYTES,
    MIN_MAX_RUNNING,
    MODE_NEW,
    PERMISSION_MODES,
    SECRET_HEADER,
    TRACE_ID_FIELD,
)
from app.repositories.json_file import write_json_atomic
from app.terminal_host.permissions import BadBackendUrlError, checked_backend_url
from app.terminal_host.sessions import (
    BadStartError,
    ExitEvent,
    InputFailedError,
    FolderMissingError,
    SessionEndedError,
    SessionLimitError,
    SessionManager,
    SessionNotFoundError,
    SessionTarget,
    SpawnFailedError,
    TaskNotActiveError,
    TaskNotFoundError,
)

log = logging.getLogger(__name__)

CONTROL_EVENT = "terminal_host.control"
OP_START = "start"
OP_END = "end"
OP_TASK_OUTPUT = "task_output"
TICK_SECONDS = 5.0
HEARTBEAT_INTERVAL_S = 2
# The WebSocket's own frame cap; the 100 KB message cap (`MAX_MESSAGE_BYTES`) is checked on the text.
MAX_FRAME_BYTES = 2**20
# The control requests that carry the backend's base URL (`backend_url`), which the permission callback posts to.
BACKEND_URL_OPS = ("start", "end", "list")
MAX_MESSAGE_ID_LENGTH = 64
MESSAGE_ID_PATTERN = re.compile(rf"[A-Za-z0-9_-]{{1,{MAX_MESSAGE_ID_LENGTH}}}")


class BadRequestError(Exception):
    """A control message the host cannot act on."""


class InboundError(Exception):
    """A viewer's frame that does not match the schema. The message is safe to send back: it never
    repeats what the viewer sent."""


@dataclass(frozen=True)
class Inbound:
    """A checked viewer frame: `send` carries `text`, `set_mode` carries `mode`, `end_task` carries the task id.
    A `send` may also carry `id`, the viewer's name for the message, which the host acknowledges."""

    type: str
    value: Optional[str] = None
    id: Optional[str] = None


def parse_inbound(message: str | bytes) -> Inbound:
    """Check one frame from a viewer against the schema, or raise `InboundError`."""
    if isinstance(message, bytes):
        raise InboundError("binary frames are not accepted")
    try:
        frame = json.loads(message)
    except ValueError as err:
        raise InboundError("the frame is not valid JSON") from err
    if not isinstance(frame, dict):
        raise InboundError("a frame is a JSON object")
    kind = frame.get("type")
    if kind == "send":
        text = frame.get("text")
        if not isinstance(text, str) or not text:
            raise InboundError("`text` must be a non-empty string")
        if len(text.encode("utf-8")) > MAX_MESSAGE_BYTES:
            raise InboundError(f"the message is larger than {MAX_MESSAGE_BYTES // 1024} KB")
        return Inbound("send", text, _message_id(frame))
    if kind == "set_mode":
        mode = frame.get("mode")
        if mode not in PERMISSION_MODES:
            raise InboundError("`mode` must be one of: " + ", ".join(PERMISSION_MODES))
        return Inbound("set_mode", mode)
    if kind == "end_task":
        task_id = frame.get("task_id")
        if not isinstance(task_id, str) or not task_id:
            raise InboundError("`task_id` must be a non-empty string")
        return Inbound("end_task", task_id)
    raise InboundError("unknown frame type")


def _message_id(frame: dict) -> Optional[str]:
    """The optional `id` of a `send` frame, or None when absent."""
    value = frame.get("id")
    if value is None:
        return None
    if not isinstance(value, str) or not MESSAGE_ID_PATTERN.fullmatch(value):
        raise InboundError(f"`id` must be 1 to {MAX_MESSAGE_ID_LENGTH} letters, digits, - or _")
    return value


def _max_running(payload: dict) -> Optional[int]:
    value = payload.get("max_running")
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or not MIN_MAX_RUNNING <= value <= MAX_MAX_RUNNING:
        raise BadRequestError(f"`max_running` must be an integer from {MIN_MAX_RUNNING} to {MAX_MAX_RUNNING}")
    return value


def _text(payload: dict, key: str) -> str:
    value = payload.get(key)
    if not isinstance(value, str) or not value:
        raise BadRequestError(f"`{key}` must be a non-empty string")
    return value


def _parse_target(raw: object) -> SessionTarget:
    if not isinstance(raw, dict):
        raise BadRequestError("`target` must be an object")
    return SessionTarget(
        target_id=_text(raw, "target_id"),
        path=_text(raw, "path"),
        guard_root=_text(raw, "guard_root"),
        label=_text(raw, "label"),
        worktree=_optional_text(raw, "worktree"),
    )


def _optional_text(payload: dict, key: str) -> Optional[str]:
    value = payload.get(key)
    if value is None:
        return None
    if not isinstance(value, str) or not value:
        raise BadRequestError(f"`{key}` must be a non-empty string or null")
    return value


def _mode(payload: dict) -> str:
    mode = payload.get("mode", MODE_NEW)
    if not isinstance(mode, str):
        raise BadRequestError("`mode` must be a string")
    return mode


def _permission_mode(payload: dict) -> Optional[str]:
    """The mode a session begins in; None (omitted) means the default."""
    mode = payload.get("permission_mode")
    if mode is None:
        return None
    if mode not in PERMISSION_MODES:
        raise BadRequestError("`permission_mode` must be one of: " + ", ".join(PERMISSION_MODES))
    return mode


def _attach_session_id(path: str) -> Optional[str]:
    if path.startswith(ATTACH_PATH_PREFIX) and path.endswith(ATTACH_PATH_SUFFIX):
        return path[len(ATTACH_PATH_PREFIX) : -len(ATTACH_PATH_SUFFIX)] or None
    return None


class HostServer:
    def __init__(
        self,
        manager: SessionManager,
        ledger_dir: Path,
        tick_seconds: float = TICK_SECONDS,
        on_backend_url: Optional[Callable[[str], None]] = None,
    ) -> None:
        self._manager = manager
        self._on_backend_url = on_backend_url
        self._host_file = ledger_dir / HOST_FILE_NAME
        self._tick_seconds = tick_seconds
        self._secret = secrets.token_urlsafe(32)
        self._server: Optional[Server] = None
        self._stopped = asyncio.Event()
        self._ticker: Optional[asyncio.Task] = None

    async def start(self) -> int:
        """Bind a free loopback port and publish `{port, secret, pid, protocol}`. Returns the port."""
        self._server = await serve(
            self._handle, LOOPBACK, 0, process_request=self._check_request, max_size=MAX_FRAME_BYTES
        )
        port = self._server.sockets[0].getsockname()[1]
        self._host_file.parent.mkdir(parents=True, exist_ok=True)
        write_json_atomic(
            self._host_file,
            {"port": port, "secret": self._secret, "pid": os.getpid(), "protocol": HOST_PROTOCOL},
        )
        self._ticker = asyncio.create_task(self._watch_idle())
        return port

    async def wait_stopped(self) -> None:
        await self._stopped.wait()

    async def stop(self) -> None:
        if self._ticker is not None:
            self._ticker.cancel()
        if self._server is not None:
            self._server.close()
            await self._server.wait_closed()
        self._remove_host_file()
        self._stopped.set()

    def _remove_host_file(self) -> None:
        try:
            published = json.loads(self._host_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        if isinstance(published, dict) and published.get("pid") == os.getpid():
            self._host_file.unlink(missing_ok=True)

    async def _watch_idle(self) -> None:
        while True:
            await asyncio.sleep(self._tick_seconds)
            if self._manager.idle_expired():
                log_context.log_event(
                    log, logging.INFO, "terminal_host.idle_exit", "The host had no sessions for its idle time and is stopping"
                )
                self._stopped.set()
                return

    def _check_request(self, connection: ServerConnection, request: Request) -> Optional[Response]:
        offered = request.headers.get(SECRET_HEADER, "")
        if not hmac.compare_digest(offered.encode("utf-8"), self._secret.encode("utf-8")):
            return connection.respond(HTTPStatus.FORBIDDEN, "forbidden\n")
        if request.path == CONTROL_PATH:
            return None
        session_id = _attach_session_id(request.path)
        if session_id is None:
            return connection.respond(HTTPStatus.NOT_FOUND, "not found\n")
        if not self._manager.has(session_id):
            return connection.respond(HTTPStatus.NOT_FOUND, "no such session\n")
        return None

    async def _handle(self, connection: ServerConnection) -> None:
        path = connection.request.path if connection.request else ""
        try:
            if path == CONTROL_PATH:
                await self._serve_control(connection)
            else:
                session_id = _attach_session_id(path)
                if session_id is not None:
                    await self._serve_attach(connection, session_id)
        except ConnectionClosed:
            return

    async def _serve_control(self, connection: ServerConnection) -> None:
        async for message in connection:
            await connection.send(json.dumps(await self._run_control(message)))

    async def _run_control(self, message: str | bytes) -> dict:
        try:
            payload = json.loads(message)
            if not isinstance(payload, dict):
                raise BadRequestError("a control message is a JSON object")
            # Bound for this one operation only, and reset even when it fails, so the next message on this
            # connection does not inherit it. A missing or malformed `trace_id` just binds nothing.
            token = log_context.set_request_id(log_context.valid_request_id(payload.get(TRACE_ID_FIELD)))
            try:
                return {"ok": True, **(await self._dispatch(payload))}
            finally:
                log_context.reset_request_id(token)
        except ValueError:
            return {"ok": False, "error": ERROR_BAD_REQUEST, "message": "not valid JSON"}
        except (BadRequestError, BadStartError, BadBackendUrlError) as err:
            return {"ok": False, "error": ERROR_BAD_REQUEST, "message": str(err)}
        except SessionLimitError as err:
            return {"ok": False, "error": ERROR_LIMIT, "message": str(err)}
        except SessionNotFoundError as err:
            return {"ok": False, "error": ERROR_NOT_FOUND, "message": f"no session {err}"}
        except TaskNotFoundError as err:
            return {"ok": False, "error": ERROR_NOT_FOUND, "message": f"no task {err}"}
        except SpawnFailedError as err:
            return {"ok": False, "error": ERROR_SPAWN_FAILED, "message": str(err)}

    async def _dispatch(self, payload: dict) -> dict:
        op = payload.get("op")
        if op in BACKEND_URL_OPS and payload.get("backend_url") is not None:
            # The latest URL wins, so a backend that restarted on another port is found again.
            url = checked_backend_url(payload["backend_url"])
            if self._on_backend_url is not None:
                self._on_backend_url(url)
        if op == "list":
            return {"sessions": self._manager.list_sessions(), "protocol": HOST_PROTOCOL}
        if op in (OP_START, OP_END):
            # The op alone: never the command, folder, environment or anything that could hold a secret.
            log_context.log_event(log, logging.INFO, CONTROL_EVENT, f"control {op}", op=op)
        if op == OP_START:
            session = await self._manager.start(
                _parse_target(payload.get("target")),
                _text(payload, "started_by"),
                _mode(payload),
                payload.get("resume_id"),
                _max_running(payload),
                _permission_mode(payload),
                payload.get(BASE_COMMIT_FIELD),  # the manager keeps it only when it is a full hex hash
            )
            return {"session": session}
        if op == OP_END:
            return {"session": await self._manager.end(_text(payload, "id"))}
        if op == OP_TASK_OUTPUT:
            session = self._manager.get(_text(payload, "id"))
            return await session.task_output(_text(payload, "task_id"))
        if op == "shutdown":
            # Stop-Ledger asks for this. The host's main loop then ends every session the clean way
            # (see `python -m app.terminal_host`) and exits; the reply goes out first.
            log_context.log_event(
                log, logging.INFO, "terminal_host.shutdown_requested", "The host was asked to shut down"
            )
            self._stopped.set()
            return {}
        raise BadRequestError(f"unknown op {op!r}")

    async def _serve_attach(self, connection: ServerConnection, session_id: str) -> None:
        try:
            viewer = self._manager.attach(session_id)
        except SessionNotFoundError:
            await connection.close(code=1008, reason="no such session")
            return
        sender: Optional[asyncio.Task] = None
        try:
            for frame in viewer.initial:  # the status, then the current turn's events
                await connection.send(json.dumps(frame))
            sender = asyncio.create_task(self._pump_output(connection, viewer))
            await self._pump_input(connection, viewer)
        finally:
            if sender is not None:
                sender.cancel()
            viewer.close()

    async def _pump_output(self, connection: ServerConnection, viewer) -> None:
        last_check = time.monotonic()
        while True:
            try:
                item = await asyncio.wait_for(viewer.queue.get(), HEARTBEAT_INTERVAL_S)
            except asyncio.TimeoutError:
                last_check = time.monotonic()
                viewer.session.check_folder()  # a change reaches every viewer's queue as a status frame
                # An idle viewer still gets a frame, so the page can tell a quiet session from a dead link.
                await connection.send(json.dumps({"type": "heartbeat"}))
                continue
            if isinstance(item, ExitEvent):
                await connection.send(
                    json.dumps(
                        {
                            "type": "exit",
                            "code": item.code,
                            "ended_at": item.ended_at,
                            "ended_by": item.ended_by,
                            "crash_tool": item.crash_tool,
                        }
                    )
                )
                return
            await connection.send(json.dumps(item))
            if time.monotonic() - last_check >= HEARTBEAT_INTERVAL_S:
                # frames that keep arriving starve the timeout above, so a busy session is checked here
                last_check = time.monotonic()
                viewer.session.check_folder()

    async def _pump_input(self, connection: ServerConnection, viewer) -> None:
        session = viewer.session
        async for message in connection:
            inbound: Optional[Inbound] = None
            try:
                inbound = parse_inbound(message)
                await self._apply(session, inbound)
            except InboundError as err:
                await self._send_error(connection, str(err))
            except SessionEndedError:
                await self._send_error(connection, "the session has ended", inbound)
            except FolderMissingError as err:
                await self._send_error(connection, f"The folder {err} was removed.", inbound)
            except TaskNotFoundError:
                await self._send_error(connection, "no such task")
            except TaskNotActiveError:
                await self._send_error(connection, "the task is not running")
            except InputFailedError:
                await self._send_error(connection, f"claude did not accept the {inbound.type}", inbound)
            else:
                if inbound.type == "send" and inbound.id is not None:
                    try:
                        await connection.send(json.dumps({"type": "sent", "id": inbound.id}))
                    except ConnectionClosed:
                        return  # the viewer left after Claude took the message: not a delivery failure

    @staticmethod
    async def _apply(session, inbound: Inbound) -> None:
        if inbound.type == "send":
            await session.send(inbound.value, inbound.id)
        elif inbound.type == "end_task":
            await session.end_task(inbound.value)
        else:
            await session.set_mode(inbound.value)

    @staticmethod
    async def _send_error(connection: ServerConnection, message: str, inbound: Optional[Inbound] = None) -> None:
        """An `error` frame; it names the message's `id` when the failed frame was a `send` that had one."""
        frame = {"type": "error", "message": message}
        if inbound is not None and inbound.id is not None:
            frame["id"] = inbound.id
        await connection.send(json.dumps(frame))
