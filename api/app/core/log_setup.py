"""Sets logging up for a process: a console handler and a rotating JSON-lines file on the root logger.

`configure(service)` is called once, from the process's startup (not at import). `reset()` undoes it.
"""

from __future__ import annotations

import logging
import os
import sys
from dataclasses import dataclass
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Optional

from app.core import data_dir, log_context, log_format

LOG_DIR_ENV = "LEDGER_LOG_DIR"
LOG_LEVEL_ENV = "LEDGER_LOG_LEVEL"
LOGS_FOLDER = "logs"

# Each process keeps at most (1 + BACKUP_COUNT) files of MAX_BYTES: 30 MB.
MAX_BYTES = 5 * 1024 * 1024
BACKUP_COUNT = 5

DEFAULT_LEVEL = "INFO"
_LEVELS = {
    "DEBUG": logging.DEBUG,
    "INFO": logging.INFO,
    "WARNING": logging.WARNING,
    "ERROR": logging.ERROR,
    "CRITICAL": logging.CRITICAL,
}

# Set on every handler this module adds, so `configure` and `reset` find them among other handlers.
_TAG = "_ledger_log_handler"

_log = logging.getLogger(__name__)

# The root logger's level before `configure` changed it, so `reset` can put it back.
_original_root_level: Optional[int] = None


# What uvicorn logs (on `uvicorn.error`) when the application raises: observed in uvicorn 0.56, the message is
# this text plus a newline. The request middleware already logged that exception with its request ID, so
# keeping uvicorn's copy would write the traceback twice.
UVICORN_LOGGER = "uvicorn.error"
UVICORN_DUPLICATE_PREFIX = "Exception in ASGI application"


class DropUvicornDuplicate(logging.Filter):
    """Drops uvicorn's "Exception in ASGI application" record and keeps every other record.

    It matches the message prefix, so a version that changes the trailing text only leaves a duplicate line.
    """

    def filter(self, record: logging.LogRecord) -> bool:
        return not (record.name == UVICORN_LOGGER and record.getMessage().startswith(UVICORN_DUPLICATE_PREFIX))


@dataclass(frozen=True)
class LogSetup:
    """What `configure` set up: the effective level name, and the log file's path (None when console only)."""

    level: str
    file: Optional[Path]


def log_folder() -> Path:
    """`LEDGER_LOG_DIR` when set, else `logs` inside the `.ledger` folder."""
    configured = os.environ.get(LOG_DIR_ENV)
    if configured:
        return Path(configured)
    return data_dir.ledger_dir() / LOGS_FOLDER


def _read_level() -> tuple[str, Optional[str]]:
    """(effective level name, the rejected value or None). An unset or empty setting is not a rejection."""
    raw = os.environ.get(LOG_LEVEL_ENV)
    if raw is None or not raw.strip():
        return DEFAULT_LEVEL, None
    name = raw.strip().upper()
    if name in _LEVELS:
        return name, None
    return DEFAULT_LEVEL, raw


def _tag(handler: logging.Handler) -> logging.Handler:
    """Mark a handler as ours and give it the uvicorn filter; the filter goes when `reset` removes the handler."""
    setattr(handler, _TAG, True)
    handler.addFilter(DropUvicornDuplicate())
    return handler


def reset() -> None:
    """Remove and close the handlers `configure` added, and restore the root logger's level."""
    global _original_root_level
    root = logging.getLogger()
    for handler in list(root.handlers):
        if getattr(handler, _TAG, False):
            root.removeHandler(handler)
            handler.close()
    if _original_root_level is not None:
        root.setLevel(_original_root_level)
        _original_root_level = None


def _file_handler(service: str, level: int) -> tuple[Optional[RotatingFileHandler], Path]:
    """The rotating file handler and its path; the handler is None when the folder cannot be created."""
    folder = log_folder()
    path = folder / f"{service}.jsonl"
    try:
        folder.mkdir(parents=True, exist_ok=True)
    except OSError as err:
        log_context.log_event(
            _log, logging.WARNING, "log.file_unavailable", "log file unavailable, logging to the console only",
            folder=str(folder), error=str(err),
        )
        return None, path
    handler = RotatingFileHandler(path, maxBytes=MAX_BYTES, backupCount=BACKUP_COUNT, encoding="utf-8", delay=True)
    handler.setLevel(level)
    handler.setFormatter(log_format.JsonFormatter(service))
    return handler, path


def configure(service: str) -> LogSetup:
    """Put a console handler and a rotating `<service>.jsonl` file on the root logger.

    - Calling it again replaces the handlers it added earlier; it never duplicates them.
    - `LEDGER_LOG_LEVEL` sets the level for both handlers; an unknown value means INFO and one WARNING line.
    - An unwritable log folder leaves the console handler only and one console WARNING; it never raises.
    """
    global _original_root_level
    reset()
    level_name, rejected = _read_level()
    level = _LEVELS[level_name]
    root = logging.getLogger()
    _original_root_level = root.level
    root.setLevel(level)

    console = logging.StreamHandler(sys.stderr)
    console.setLevel(level)
    console.setFormatter(log_format.ConsoleFormatter())
    root.addHandler(_tag(console))

    # The console handler goes in first so a problem with the file is reported there, once.
    file_handler, path = _file_handler(service, level)
    if file_handler is not None:
        root.addHandler(_tag(file_handler))

    if rejected is not None:
        log_context.log_event(
            _log, logging.WARNING, "log.level_invalid",
            f"{LOG_LEVEL_ENV} value was not understood, using {DEFAULT_LEVEL}", value=rejected,
        )
    return LogSetup(level=level_name, file=path if file_handler is not None else None)
