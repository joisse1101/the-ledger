"""A stand-in for `TerminalHostClient`: no host process, no `claude`, no sockets."""

from __future__ import annotations

import asyncio
from typing import Any, Mapping, Optional

from app.infra.terminal_host_client import (
    TerminalHostError,
    TerminalSessionLimitError,
    TerminalSessionNotFoundError,
)

_END = object()
LIMIT = 4


class FakeConnection:
    """What `attach` returns: preloaded frames out, everything the relay sends recorded."""

    def __init__(self, frames: list) -> None:
        self._queue: asyncio.Queue = asyncio.Queue()
        for frame in frames:
            self._queue.put_nowait(frame)
        self.sent: list = []
        self.closed = False

    def __aiter__(self) -> "FakeConnection":
        return self

    async def __anext__(self):
        item = await self._queue.get()
        if item is _END:
            raise StopAsyncIteration
        return item

    async def send(self, frame) -> None:
        self.sent.append(frame)

    async def close(self) -> None:
        self.closed = True
        self._queue.put_nowait(_END)


class FakeHostClient:
    def __init__(self) -> None:
        self.sessions: dict[str, dict[str, Any]] = {}
        self.started: list[dict[str, Any]] = []
        self.ensure_host_calls = 0
        self.if_running_calls = 0
        self.fail_with: Optional[Exception] = None
        self.if_running_fails = False
        self.frames: list = []
        self.connections: list[FakeConnection] = []
        # (session id, task id) -> {text, truncated, source}: the tasks a session lists
        self.task_outputs: dict[tuple[str, str], dict[str, Any]] = {}

    def add_session(
        self, session_id: str, status: str = "running", claude_session_id: Optional[str] = "same"
    ) -> None:
        """A portal session record. By default it runs the Claude session of the same id; pass None for
        one whose Claude session is not known yet."""
        claude_id = session_id if claude_session_id == "same" else claude_session_id
        self.sessions[session_id] = {"id": session_id, "claude_session_id": claude_id, "target_id": "t",
                                     "label": "app", "status": status, "state": "idle",
                                     "permission_mode": "default", "started_by": "local", "viewers": 0}

    async def ensure_host(self):
        self.ensure_host_calls += 1

    async def list_sessions(self) -> list[dict[str, Any]]:
        self._maybe_fail()
        return list(self.sessions.values())

    async def list_sessions_if_running(self) -> list[dict[str, Any]]:
        self.if_running_calls += 1
        if self.if_running_fails:
            raise TerminalHostError("host is gone")
        return list(self.sessions.values())

    async def start(
        self,
        target: Mapping[str, str],
        started_by: str,
        cols: int = 80,
        rows: int = 24,
        mode: str = "new",
        resume_id: Optional[str] = None,
        max_running: Optional[int] = None,
        permission_mode: Optional[str] = None,
        base_commit: Optional[str] = None,
    ):
        self._maybe_fail()
        limit = LIMIT if max_running is None else max_running
        if sum(1 for s in self.sessions.values() if s["status"] == "running") >= limit:
            raise TerminalSessionLimitError(f"{limit} portal sessions already run")
        session_id = f"session-{len(self.started) + 1}"
        self.started.append({"target": dict(target), "started_by": started_by, "cols": cols, "rows": rows,
                             "mode": mode, "resume_id": resume_id, "max_running": max_running,
                             "permission_mode": permission_mode, "base_commit": base_commit})
        self.add_session(session_id, claude_session_id=resume_id)
        self.sessions[session_id].update(target_id=target["target_id"], started_by=started_by,
                                         permission_mode=permission_mode or "default", base_commit=base_commit)
        return self.sessions[session_id]

    async def end(self, session_id: str):
        self._maybe_fail()
        if session_id not in self.sessions:
            raise TerminalSessionNotFoundError(session_id)
        self.sessions[session_id]["status"] = "exited"
        return self.sessions[session_id]

    async def task_output(self, session_id: str, task_id: str) -> dict[str, Any]:
        self._maybe_fail()
        output = self.task_outputs.get((session_id, task_id))
        if session_id not in self.sessions or output is None:
            raise TerminalSessionNotFoundError(session_id)
        return {"ok": True, **output}

    async def attach(self, session_id: str) -> FakeConnection:
        self._maybe_fail()
        if session_id not in self.sessions:
            raise TerminalSessionNotFoundError(session_id)
        connection = FakeConnection(list(self.frames))
        self.connections.append(connection)
        return connection

    def _maybe_fail(self) -> None:
        if self.fail_with is not None:
            raise self.fail_with
