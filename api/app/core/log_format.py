"""How a log record is written: a JSON line shaped like the OpenTelemetry log data model, and a console line.

Both formatters mask secrets (see `redact_text` and `redact_value`), so no handler can forget to.
"""

from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timezone
from typing import Any, Optional

from app.core import instance, log_context

MASK = "***"

# OpenTelemetry severity numbers by the first level at or above which they apply: a custom level between two
# standard ones takes the lower one's number.
_SEVERITY_NUMBERS = (
    (logging.CRITICAL, 21),
    (logging.ERROR, 17),
    (logging.WARNING, 13),
    (logging.INFO, 9),
    (logging.NOTSET, 5),
)

# An attribute whose name contains one of these words (any case) is written as MASK.
SECRET_KEY_WORDS = ("token", "secret", "key", "ticket", "authorization", "cookie", "password")

_BEARER = re.compile(r"(\bbearer\s+)[^\s\"',;]+", re.IGNORECASE)
_TOKEN_PAIR = re.compile(r"(token\s*=\s*)[^\s\"',;&]+", re.IGNORECASE)

_CONSOLE_REQUEST_ID_WIDTH = 8


def severity_number(levelno: int) -> int:
    """The OpenTelemetry severity number for a `logging` level number."""
    for floor, number in _SEVERITY_NUMBERS:
        if levelno >= floor:
            return number
    return _SEVERITY_NUMBERS[-1][1]


def _utc_timestamp(created: float) -> str:
    """ISO 8601 in UTC with milliseconds and a `Z` suffix."""
    return datetime.fromtimestamp(created, tz=timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def is_secret_key(key: object) -> bool:
    return isinstance(key, str) and any(word in key.lower() for word in SECRET_KEY_WORDS)


def redact_text(text: str) -> str:
    """Mask the value in a `Bearer <value>` or `token=<value>` shape. The backstop for a message or traceback."""
    return _TOKEN_PAIR.sub(rf"\g<1>{MASK}", _BEARER.sub(rf"\g<1>{MASK}", text))


def redact_value(value: Any) -> Any:
    """Mask secret-named keys inside dicts, and the shapes of `redact_text` inside strings, at any depth."""
    if isinstance(value, str):
        return redact_text(value)
    if isinstance(value, dict):
        return {k: MASK if is_secret_key(k) else redact_value(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [redact_value(item) for item in value]
    return value


def _event_fields(record: logging.LogRecord) -> tuple[Optional[str], dict[str, Any]]:
    payload = getattr(record, log_context.RECORD_KEY, None) or {}
    return payload.get("event"), dict(payload.get("attributes") or {})


def _attributes(record: logging.LogRecord) -> dict[str, Any]:
    """The record's attributes with `event` first when set, secrets masked. Empty for an old-style call."""
    event, attributes = _event_fields(record)
    redacted = {k: MASK if is_secret_key(k) else redact_value(v) for k, v in attributes.items()}
    return {"event": event, **redacted} if event else redacted


def _exception(record: logging.LogRecord, formatter: logging.Formatter) -> Optional[tuple[str, str, str]]:
    """(type, message, traceback text) of the attached exception, masked, or None."""
    if not record.exc_info or record.exc_info[0] is None:
        return None
    exc_type, exc_value, _ = record.exc_info
    name = exc_type.__qualname__ if exc_type.__module__ == "builtins" else f"{exc_type.__module__}.{exc_type.__qualname__}"
    return name, redact_text(str(exc_value)), redact_text(formatter.formatException(record.exc_info))


class JsonFormatter(logging.Formatter):
    """One JSON object per record: `timestamp`, `severity_text`, `severity_number`, `body`, `attributes`,
    `resource` and, inside a request, `trace_id`.

    - The exception, when there is one, goes into `attributes` as `exception.type`, `exception.message` and
      `exception.stacktrace`.
    - `resource` holds `service.name`, `ledger.role` (stable or dev) and `service.version` when the copy has one.
    """

    def __init__(self, service: str, copy: Optional[instance.Instance] = None) -> None:
        super().__init__()
        copy = copy or instance.current()
        self._resource = {"service.name": service, "ledger.role": copy.role}
        if copy.version:
            self._resource["service.version"] = copy.version

    def format(self, record: logging.LogRecord) -> str:
        attributes = _attributes(record)
        exception = _exception(record, self)
        if exception:
            attributes["exception.type"], attributes["exception.message"], attributes["exception.stacktrace"] = exception
        line: dict[str, Any] = {
            "timestamp": _utc_timestamp(record.created),
            "severity_text": record.levelname,
            "severity_number": severity_number(record.levelno),
            "body": redact_text(record.getMessage()),
            "attributes": attributes,
            "resource": self._resource,
        }
        trace_id = log_context.get_request_id()
        if trace_id:
            line["trace_id"] = trace_id
        return json.dumps(line, default=str, ensure_ascii=False)


class ConsoleFormatter(logging.Formatter):
    """A readable line: time, level, logger, body, `key=value` attributes and the request ID's first 8 characters."""

    def format(self, record: logging.LogRecord) -> str:
        clock = datetime.fromtimestamp(record.created).strftime("%H:%M:%S")
        parts = [clock, f"{record.levelname:<8}", record.name, redact_text(record.getMessage())]
        parts.extend(f"{key}={value}" for key, value in _attributes(record).items())
        request_id = log_context.get_request_id()
        if request_id:
            parts.append(f"request={request_id[:_CONSOLE_REQUEST_ID_WIDTH]}")
        line = " ".join(parts)
        exception = _exception(record, self)
        if exception:
            line += "\n" + exception[2]
        return line
