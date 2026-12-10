"""The snapshot rescan: serialised under one lock, and repeated on a timer while the server is up."""

from __future__ import annotations

import asyncio
import logging
import threading
import time
from datetime import datetime

from app.core.log_context import log_event
from app.repositories.db import snapshot

logger = logging.getLogger(__name__)

# Where a rescan came from, as `snapshot.rescan` reports it.
STARTUP = "startup"
TIMER = "timer"
MANUAL = "manual"

# The background rescan runs every 10 minutes for as long as the server is up.
REFRESH_INTERVAL_SECONDS = 10 * 60

# refresh() rewrites both tables and can take seconds on a big history, so it is
# serialised process-wide: startup, the timer and POST /api/refresh never overlap. Routes that
# delete rows take it too, so a concurrent rescan can't re-add them.
lock = threading.Lock()


def _log_rescan(trigger: str, started: float) -> None:
    duration_ms = round((time.perf_counter() - started) * 1000)
    log_event(logger, logging.INFO, "snapshot.rescan", "The snapshot was rescanned", trigger=trigger, duration_ms=duration_ms)


def locked_refresh(trigger: str = MANUAL) -> datetime:
    with lock:
        started = time.perf_counter()
        refreshed_at = snapshot.refresh()
    _log_rescan(trigger, started)
    return refreshed_at


def startup_snapshot() -> None:
    with lock:
        started = time.perf_counter()
        snapshot.startup()
    _log_rescan(STARTUP, started)


async def refresh_loop(interval: float = REFRESH_INTERVAL_SECONDS) -> None:
    """Rescan every `interval` seconds, in a worker thread, until cancelled."""
    while True:
        await asyncio.sleep(interval)
        try:
            await asyncio.to_thread(locked_refresh, TIMER)
        except Exception as err:
            # A bad scan must not end the loop; the next tick tries again.
            log_event(
                logger, logging.ERROR, "snapshot.refresh_failed", "The background rescan failed",
                error_type=type(err).__name__, exc_info=True,
            )
