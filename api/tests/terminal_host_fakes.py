"""A fake Claude Agent SDK client and process killer for the terminal host tests. No real `claude` starts."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from claude_agent_sdk import (
    AssistantMessage,
    ConversationResetMessage,
    ResultMessage,
    SystemMessage,
    TextBlock,
    ToolResultBlock,
    ToolUseBlock,
    UserMessage,
)

_END = object()


class FakeSdkClient:
    """Stands in for `ClaudeSDKClient`: tests push messages in with `feed`, and read what the host sent."""

    def __init__(self, options: Any, pid: int) -> None:
        self.options = options
        self.pid = pid
        self.connected = False
        self.disconnected = False
        self.queries: list[str] = []
        self.interrupts = 0
        self.modes: list[str] = []
        self.refuse_input: Optional[Exception] = None
        self.server_info: Optional[dict] = None  # what `get_server_info` answers; None as before the CLI replies
        self.server_info_error: Optional[Exception] = None
        self.stuck = False  # True: `disconnect` does not end the message stream, as a hung child would
        self._messages: asyncio.Queue = asyncio.Queue()

    async def connect(self) -> None:
        self.connected = True

    async def get_server_info(self) -> Optional[dict]:
        if self.server_info_error is not None:
            raise self.server_info_error
        return self.server_info

    async def query(self, text: str) -> None:
        self._check_input()
        self.queries.append(text)

    async def interrupt(self) -> None:
        self._check_input()
        self.interrupts += 1

    async def set_permission_mode(self, mode: str) -> None:
        self._check_input()
        self.modes.append(mode)

    async def disconnect(self) -> None:
        self.disconnected = True
        if not self.stuck:
            self._messages.put_nowait(_END)

    async def receive_messages(self):
        while True:
            item = await self._messages.get()
            if item is _END:
                return
            if isinstance(item, Exception):
                raise item
            yield item

    def feed(self, message: object) -> None:
        self._messages.put_nowait(message)

    def finish(self) -> None:
        self._messages.put_nowait(_END)

    def crash(self, error: Exception) -> None:
        self._messages.put_nowait(error)

    def _check_input(self) -> None:
        if self.refuse_input is not None:
            raise self.refuse_input


class FakeSdkFactory:
    """The `client_factory` of a `SessionManager`: builds fake clients and keeps them."""

    def __init__(self) -> None:
        self.clients: list[FakeSdkClient] = []
        self.connect_error: Optional[Exception] = None
        self.server_info: Optional[dict] = None  # handed to each client built next
        self.server_info_error: Optional[Exception] = None

    def __call__(self, options: Any) -> FakeSdkClient:
        client = FakeSdkClient(options, 1000 + len(self.clients))
        client.server_info = self.server_info
        client.server_info_error = self.server_info_error
        if self.connect_error is not None:
            error = self.connect_error

            async def failing_connect() -> None:
                raise error

            client.connect = failing_connect  # type: ignore[method-assign]
        self.clients.append(client)
        return client

    def finish_all(self) -> None:
        for client in self.clients:
            client.finish()


def pid_of(client: FakeSdkClient) -> int:
    return client.pid


class FakeKiller:
    """Records the pids a tree kill was asked for. `children` maps a pid to its child pids: a kill takes the
    whole tree down. `error` makes every kill fail, as a child that refuses to stop does."""

    def __init__(self, children: Optional[dict[int, list[int]]] = None) -> None:
        self.killed: list[int] = []
        self.children = children or {}
        self.dead: set[int] = set()
        self.error: Optional[Exception] = None

    def kill(self, pid: int) -> None:
        self.killed.append(pid)
        if self.error is not None:
            raise self.error
        pending = [pid]
        while pending:
            current = pending.pop()
            self.dead.add(current)
            pending.extend(self.children.get(current, []))


class FakeClock:
    def __init__(self) -> None:
        self.now = datetime(2026, 1, 1, tzinfo=timezone.utc)

    def __call__(self) -> datetime:
        return self.now

    def advance(self, **kwargs: float) -> None:
        self.now += timedelta(**kwargs)


def init_message(
    session_id: str, commands: tuple[str, ...] = ("compact", "clear"), mode: str = "default", model: str = "",
):
    data = {"session_id": session_id, "slash_commands": list(commands), "permissionMode": mode}
    if model:
        data["model"] = model
    return SystemMessage(subtype="init", data=data)


def text_message(
    text: str, session_id: str, model: str = "m", parent_tool_use_id: str | None = None
) -> AssistantMessage:
    return AssistantMessage(
        content=[TextBlock(text=text)], model=model, session_id=session_id, parent_tool_use_id=parent_tool_use_id
    )


def tool_use_message(tool_id: str, name: str, tool_input: dict, session_id: str) -> AssistantMessage:
    return AssistantMessage(
        content=[ToolUseBlock(id=tool_id, name=name, input=tool_input)], model="m", session_id=session_id
    )


def tool_result_message(tool_id: str) -> UserMessage:
    return UserMessage(content=[ToolResultBlock(tool_use_id=tool_id, content="done")])


def result_message(session_id: str) -> ResultMessage:
    return ResultMessage(
        subtype="success", duration_ms=1, duration_api_ms=1, is_error=False, num_turns=1, session_id=session_id
    )


def reset_message(old_session_id: str) -> ConversationResetMessage:
    return ConversationResetMessage(new_conversation_id="conv-2", uuid="u-reset", session_id=old_session_id)
