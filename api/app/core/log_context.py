"""The request ID that follows a request through the backend, and the helper that logs an event with attributes."""

from __future__ import annotations

import logging
import re
from contextvars import ContextVar, Token
from typing import Any, Optional

# The one `extra` key `log_event` uses. `logging` raises when `extra` reuses a reserved LogRecord name
# (`name`, `level`, `message`, ...), so every event field travels inside this single entry. The value is
# a dict `{"event": <name or None>, "attributes": {...}}`; `log_format` reads it back from the record.
RECORD_KEY = "ledger_log"

# The ASGI scope key under which `security.py` leaves the reason it refused a request or WebSocket, and from
# which `request_log.py` copies it onto the access line. It lives here because both import this module and
# `request_log` already imports `security`, so neither can import the other's constant.
REFUSAL_SCOPE_KEY = "ledger.refusal_reason"

# What a request ID looks like: a UUID without dashes, the width of an OpenTelemetry trace ID.
_REQUEST_ID = re.compile(r"[0-9a-f]{32}")

_request_id: ContextVar[Optional[str]] = ContextVar("ledger_request_id", default=None)


def valid_request_id(value: object) -> Optional[str]:
    """`value` when it is a request ID (a string of exactly 32 lowercase hex digits), else None.

    A caller's ID (the `X-Request-ID` header, the host control message) is only trusted in this shape, so a
    caller cannot put text into the log.
    """
    if isinstance(value, str) and _REQUEST_ID.fullmatch(value):
        return value
    return None


def get_request_id() -> Optional[str]:
    """The current request's ID, or None outside a request."""
    return _request_id.get()


def set_request_id(request_id: Optional[str]) -> Token:
    """Make `request_id` the current ID. Pass the returned token to `reset_request_id` when the request ends."""
    return _request_id.set(request_id)


def reset_request_id(token: Token) -> None:
    _request_id.reset(token)


def log_event(logger: logging.Logger, level: int, event: str, message: str, /, **attributes: Any) -> None:
    """Log `message` at `level` as the event `event`, with `attributes` as key/value pairs.

    - The first four arguments are positional-only, so an attribute may be called `name` or `level`.
    - `exc_info` is not an attribute: it is handed to `logging` (True inside an `except` block, or an exception)
      so the traceback is attached to the record.
    """
    exc_info = attributes.pop("exc_info", None)
    logger.log(
        level,
        message,
        exc_info=exc_info,
        stacklevel=2,
        extra={RECORD_KEY: {"event": event, "attributes": attributes}},
    )
