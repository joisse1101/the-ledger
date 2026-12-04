"""A session's messages, read from its transcript file a page at a time."""

from __future__ import annotations

from dataclasses import dataclass
from itertools import islice

from app.domain.transcript_messages import MAX_FIELD_CHARS, Message, parse_messages  # noqa: F401 (re-exported for the tool text)
from app.services import session_service
from app.services.errors import NotFound

DEFAULT_LIMIT = 50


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
