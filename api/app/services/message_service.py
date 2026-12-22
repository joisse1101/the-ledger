"""A session's messages, read from its transcript file a page at a time."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from itertools import islice
from typing import Iterator, Optional

from app.domain.transcript_messages import (  # noqa: F401 (MAX_FIELD_CHARS is re-exported for the tool text)
    MAX_FIELD_CHARS, AnchoredMessage, Message, anchor_messages, parse_messages,
)
from app.services import session_service
from app.services.errors import NotFound

DEFAULT_LIMIT = 50
HISTORY_LIMIT = 200


@dataclass(frozen=True)
class MessagePage:
    session_id: str
    offset: int
    messages: list[Message]
    has_more: bool


def read_messages(session_id: str, offset: int, limit: int, include_tool_activity: bool) -> MessagePage:
    """Messages `offset` to `offset + limit` of the session. The file is found through the app's
    record of the session, never a client path, and read only as far as the page and one more
    message, which is what says whether another page follows."""
    path = session_service.transcript_file(session_id)
    if path is None or not path.is_file():
        raise NotFound("this session's messages are no longer available (its transcript file is gone)")
    try:
        with path.open(encoding="utf-8", errors="replace") as lines:
            kept = list(islice(parse_messages(lines, include_tool_activity), offset, offset + limit + 1))
    except FileNotFoundError as err:  # removed between the check and the open
        raise NotFound("this session's messages are no longer available (its transcript file is gone)") from err
    return MessagePage(session_id, offset, kept[:limit], len(kept) > limit)


_GONE = "this session's messages are no longer available (its transcript file is gone)"


@dataclass(frozen=True)
class AnchoredPage:
    messages: list[AnchoredMessage]
    has_more: bool


def read_anchored(session_id: str, offset: int, limit: int) -> AnchoredPage:
    """Messages `offset` to `offset + limit` counted with tool activity included, each with the
    index and block position a flag stores. Streams the file as far as the page and one more."""
    path = session_service.transcript_file(session_id)
    if path is None or not path.is_file():
        raise NotFound(_GONE)
    try:
        with path.open(encoding="utf-8", errors="replace") as lines:
            kept = list(islice(anchor_messages(parse_messages(lines, True)), offset, offset + limit + 1))
    except FileNotFoundError as err:  # removed between the check and the open
        raise NotFound(_GONE) from err
    return AnchoredPage(kept[:limit], len(kept) > limit)


def scan_anchored(session_id: str) -> Iterator[AnchoredMessage]:
    """Every message with its anchor, streamed in transcript order."""
    path = session_service.transcript_file(session_id)
    if path is None or not path.is_file():
        raise NotFound(_GONE)
    try:
        with path.open(encoding="utf-8", errors="replace") as lines:
            yield from anchor_messages(parse_messages(lines, True))
    except FileNotFoundError as err:  # removed between the check and the open
        raise NotFound(_GONE) from err


def find_anchored(session_id: str, index: int) -> Optional[AnchoredMessage]:
    """The message at `index`, or None when the transcript has fewer messages."""
    page = read_anchored(session_id, index, 1)
    return page.messages[0] if page.messages else None


@dataclass(frozen=True)
class HistoryPage:
    messages: list[Message]  # oldest to newest
    next_before: Optional[int]  # pass as `before` for the next older page; None when this one reaches the start


def read_newest(session_id: str, before: Optional[int], limit: int) -> HistoryPage:
    """The `limit` messages that precede position `before` (the newest ones when `before` is None).
    A position counts messages from the start of the transcript, so it stays valid while the file grows.
    The file is streamed and only the page is kept in memory."""
    path = session_service.transcript_file(session_id)
    if path is None or not path.is_file():
        raise NotFound("this session's messages are no longer available (its transcript file is gone)")
    window: deque[Message] = deque(maxlen=limit)
    end = 0
    try:
        with path.open(encoding="utf-8", errors="replace") as lines:
            for message in islice(parse_messages(lines, True), before):
                window.append(message)
                end += 1
    except FileNotFoundError as err:  # removed between the check and the open
        raise NotFound("this session's messages are no longer available (its transcript file is gone)") from err
    start = end - len(window)
    return HistoryPage(list(window), start if start > 0 else None)
