"""Relays one browser's terminal WebSocket to the session host, frame for frame."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging

from starlette.websockets import WebSocket, WebSocketDisconnect, WebSocketState
from websockets.asyncio.client import ClientConnection
from websockets.exceptions import ConnectionClosed

from app.core.log_context import log_event
from app.services import terminal_service

logger = logging.getLogger(__name__)

NORMAL_CLOSE = 1000


def _log_already_closed(err: Exception) -> None:
    """The browser went first; expected, so INFO. Only the error's type: its text can hold a user's path."""
    log_event(
        logger, logging.INFO, "terminal.relay_closed", "The browser connection was already closed",
        result="already_closed", error_type=type(err).__name__,
    )


class Viewer:
    """One accepted browser connection and its host connection."""

    def __init__(self, websocket: WebSocket, host: ClientConnection, local: bool) -> None:
        self._websocket = websocket
        self._host = host
        self._local = local
        self._tasks: list[asyncio.Task] = []

    async def run(self) -> None:
        """Relay both ways until either side ends, then close both. The session keeps running."""
        self._tasks = [
            asyncio.create_task(self._browser_to_host()),
            asyncio.create_task(self._host_to_browser()),
        ]
        try:
            await asyncio.wait(self._tasks, return_when=asyncio.FIRST_COMPLETED)
        finally:
            await self._stop()

    async def close_with_reason(self, reason: str) -> None:
        """Tell the browser why with a `closed` status frame, then close; used on revoke and Remote off."""
        await self._send_text(json.dumps({"type": "closed", "reason": reason}))
        await self._close_browser()
        await self._stop()

    async def _browser_to_host(self) -> None:
        try:
            while True:
                message = await self._websocket.receive()
                if message["type"] == "websocket.disconnect":
                    return
                frame = message.get("text") if message.get("text") is not None else message.get("bytes")
                if frame is None:
                    continue
                refusal = terminal_service.refused_frame(frame, self._local)
                if refusal is not None:
                    # Which frame and why are not logged: the frame is what the user typed or picked.
                    log_event(logger, logging.INFO, "terminal.frame_refused", "A frame from the browser was refused")
                    await self._send_text(json.dumps({"type": "error", "message": refusal}))
                    continue
                await self._host.send(frame)
        except ConnectionClosed:
            return

    async def _host_to_browser(self) -> None:
        try:
            async for frame in self._host:
                if isinstance(frame, str):
                    await self._websocket.send_text(frame)
                else:
                    await self._websocket.send_bytes(frame)
        except (ConnectionClosed, WebSocketDisconnect, RuntimeError):
            return

    async def _send_text(self, text: str) -> None:
        try:
            await self._websocket.send_text(text)
        except (WebSocketDisconnect, RuntimeError) as err:
            _log_already_closed(err)

    async def _close_browser(self) -> None:
        if self._websocket.application_state == WebSocketState.DISCONNECTED:
            return
        try:
            await self._websocket.close(NORMAL_CLOSE)
        except (WebSocketDisconnect, RuntimeError) as err:
            _log_already_closed(err)

    async def _stop(self) -> None:
        others = [task for task in self._tasks if task is not asyncio.current_task()]
        for task in others:
            task.cancel()
        for task in others:
            with contextlib.suppress(asyncio.CancelledError):
                await task
        await self._host.close()
        await self._close_browser()
