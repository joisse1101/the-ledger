"""Shared test helper that reads log events instead of message text.

`logged` keeps every line the app wrote during a test, as the parsed JSON the log file would hold. It cannot
use `caplog`: `trace_id` is read from a context variable when the line is formatted, and the record does not
store it, so the handler formats each record while it is emitted (still inside the request).

`conftest.py` imports `logged`, so every test can ask for it.
"""

from __future__ import annotations

import json
import logging
from typing import Any

import pytest

from app.core.log_format import JsonFormatter

# Only the app's own loggers (named after their module, `app.<package>.<module>`): the test client's
# library logs a line per request too.
APP_LOGGER_PREFIX = "app."

EVENT_KEY = "event"


class _Collect(logging.Handler):
    def __init__(self, written: list[dict]) -> None:
        super().__init__()
        self._written = written
        self.setFormatter(JsonFormatter("backend"))

    def emit(self, record: logging.LogRecord) -> None:
        if record.name.startswith(APP_LOGGER_PREFIX):
            self._written.append(json.loads(self.format(record)))


@pytest.fixture
def logged():
    """Every app log line written during a test, as parsed JSON (with `trace_id` when one was set)."""
    written: list[dict] = []
    handler = _Collect(written)
    root = logging.getLogger()
    previous_level = root.level
    root.addHandler(handler)
    root.setLevel(logging.DEBUG)
    yield written
    root.removeHandler(handler)
    root.setLevel(previous_level)


def events(lines: list[dict]) -> list[tuple[Any, str, dict]]:
    """`(event, severity, attributes)` for each line; `event` is None for an old-style message and
    `attributes` leaves out the `event` key."""
    return [
        (
            line["attributes"].get(EVENT_KEY),
            line["severity_text"],
            {key: value for key, value in line["attributes"].items() if key != EVENT_KEY},
        )
        for line in lines
    ]


def named(lines: list[dict], event: str) -> list[dict]:
    """The whole parsed lines whose event is `event`, for a test that needs the body, `trace_id` or exception."""
    return [line for line in lines if line["attributes"].get(EVENT_KEY) == event]
