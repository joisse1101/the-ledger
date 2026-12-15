"""A portal session's background tasks, kept from the SDK's four task messages. Pure: no I/O.

Every handler returns True when the snapshot changed, so the caller knows whether to broadcast it.
"""

from __future__ import annotations

import time
from collections import OrderedDict, deque
from dataclasses import dataclass, field
from typing import Any, Callable

from app.core.terminal_host import (
    MAX_BACKGROUND_TASKS,
    MAX_REMEMBERED_AGENT_CALLS,
    SUBAGENT_TOOL_NAMES,
    TASK_PROGRESS_MAX_LINES,
)

STATE_RUNNING = "running"
STATE_WAITING = "waiting"
STATE_DONE = "done"
STATE_FAILED = "failed"

# The SDK's status words and the state each one shows as.
_STATE_BY_STATUS = {
    "running": STATE_RUNNING,
    "paused": STATE_WAITING,
    "pending": STATE_WAITING,
    "completed": STATE_DONE,
    "stopped": STATE_DONE,
    "killed": STATE_DONE,
    "failed": STATE_FAILED,
}
_END_STATUSES = frozenset({"completed", "failed", "stopped", "killed"})
_ACTIVE_STATES = (STATE_RUNNING, STATE_WAITING)


@dataclass
class _Task:
    id: str
    name: str
    description: str
    state: str
    started_at: float
    end_status: str | None = None
    ended_at: float | None = None
    last_tool: str | None = None
    summary: str | None = None
    output_file: str | None = None
    unfinished: bool = False
    progress: deque[str] = field(default_factory=lambda: deque(maxlen=TASK_PROGRESS_MAX_LINES))

    def as_item(self) -> dict[str, Any]:
        return {
            "id": self.id, "name": self.name, "description": self.description, "state": self.state,
            "end_status": self.end_status, "started_at": self.started_at, "ended_at": self.ended_at,
            "last_tool": self.last_tool, "summary": self.summary, "output_file": self.output_file,
            "unfinished": self.unfinished,
        }


class TaskBook:
    def __init__(self, clock: Callable[[], float] = time.time) -> None:
        self._clock = clock
        self._tasks: dict[str, _Task] = {}  # insertion order is start order
        self._omitted: set[str] = set()
        self._agent_types: OrderedDict[str, str] = OrderedDict()

    def remember_tool_use(self, tool_use_id: str, tool_name: str, tool_input: Any) -> None:
        """Remember an Agent tool call's `subagent_type`, to name the task that call starts."""
        if tool_name not in SUBAGENT_TOOL_NAMES or not isinstance(tool_input, dict):
            return
        subagent_type = tool_input.get("subagent_type")
        if not isinstance(subagent_type, str) or not subagent_type:
            return
        self._agent_types[tool_use_id] = subagent_type
        self._agent_types.move_to_end(tool_use_id)
        while len(self._agent_types) > MAX_REMEMBERED_AGENT_CALLS:
            self._agent_types.popitem(last=False)

    def on_started(self, message: Any) -> bool:
        task_id = message.task_id
        if task_id in self._tasks or task_id in self._omitted:
            return False
        if len(self._tasks) >= MAX_BACKGROUND_TASKS and not self._make_room():
            self._omitted.add(task_id)
            return True
        self._tasks[task_id] = _Task(
            id=task_id, name=self._name_for(message), description=message.description,
            state=STATE_RUNNING, started_at=self._clock(),
        )
        return True

    def on_progress(self, message: Any) -> bool:
        task = self._tasks.get(message.task_id)
        last_tool = getattr(message, "last_tool_name", None)
        if task is None:
            return False
        task.progress.append(f"{message.description} ({last_tool})" if last_tool else message.description)
        if not last_tool or task.last_tool == last_tool:
            return False
        task.last_tool = last_tool
        return True

    def on_ended(self, message: Any) -> bool:
        """A task-notification: its status is terminal and it carries the summary and output file."""
        changed = self._apply_status(message.task_id, message.status)
        task = self._tasks.get(message.task_id)
        if task is None or task.unfinished:
            return changed
        summary = message.summary or None
        output_file = message.output_file or None
        if (task.summary, task.output_file) != (summary, output_file):
            if summary and summary != task.summary:
                task.progress.append(summary)
            task.summary, task.output_file = summary, output_file
            changed = True
        return changed

    def on_updated(self, message: Any) -> bool:
        patch = message.patch if isinstance(message.patch, dict) else {}
        return self._apply_status(message.task_id, patch.get("status") or message.status)

    def mark_unfinished(self) -> bool:
        changed = False
        for task in self._tasks.values():
            if task.state in _ACTIVE_STATES and not task.unfinished:
                task.unfinished = True
                changed = True
        return changed

    def snapshot(self) -> tuple[list[dict[str, Any]], int]:
        """The listed tasks in start order, and how many were left out."""
        return [task.as_item() for task in self._tasks.values()], len(self._omitted)

    def find(self, task_id: str) -> dict[str, Any] | None:
        """The listed task as its snapshot item, or None when it is not listed."""
        task = self._tasks.get(task_id)
        return task.as_item() if task is not None else None

    def progress_lines(self, task_id: str) -> list[str]:
        """The kept progress lines of a listed task, oldest first; empty for an unlisted one."""
        task = self._tasks.get(task_id)
        return list(task.progress) if task is not None else []

    def _name_for(self, message: Any) -> str:
        data = getattr(message, "data", None) or {}
        return (
            data.get("subagent_type")
            or self._agent_types.get(message.tool_use_id or "")
            or message.task_type
            or message.description
        )

    def _apply_status(self, task_id: str, status: str | None) -> bool:
        state = _STATE_BY_STATUS.get(status or "")
        if state is None:
            return False
        task = self._tasks.get(task_id)
        if task is None:
            if status in _END_STATUSES and task_id in self._omitted:
                self._omitted.discard(task_id)
                return True
            return False
        if task.state not in _ACTIVE_STATES or task.unfinished or task.state == state:
            return False
        task.state = state
        if status in _END_STATUSES:
            task.end_status = status
            task.ended_at = self._clock()
        return True

    def _make_room(self) -> bool:
        """Remove the oldest done task, else the oldest failed one. False when every task is active."""
        for state in (STATE_DONE, STATE_FAILED):
            for task_id, task in self._tasks.items():
                if task.state == state:
                    del self._tasks[task_id]
                    return True
        return False
