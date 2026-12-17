"""The checkpoint timer: runs the summariser every 1 or 2 hours (a setting) while the server is up."""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Callable

from app.core.log_context import log_event
from app.services import checkpoint_service, settings_service

logger = logging.getLogger(__name__)

TICK_SECONDS = 60


def is_due(last_run: float, now: float, interval_hours: int) -> bool:
    """True once `interval_hours` have passed since `last_run` (both in seconds on one clock)."""
    return now - last_run >= interval_hours * 3600


async def checkpoint_loop(
    tick: float = TICK_SECONDS,
    clock: Callable[[], float] = time.monotonic,
    interval_hours: Callable[[], int] = settings_service.get_checkpoint_hours,
    run: Callable[[], object] = checkpoint_service.run_due,
) -> None:
    """Check every `tick` seconds and run when due. The first run is one interval after start, so starting
    the app never spends plan usage at once. A failed run never ends the loop."""
    last_run = clock()
    while True:
        await asyncio.sleep(tick)
        if not is_due(last_run, clock(), interval_hours()):
            continue
        last_run = clock()
        try:
            await asyncio.to_thread(run)
        except Exception as err:
            log_event(
                logger, logging.ERROR, "checkpoint.run_failed", "The checkpoint run failed",
                error_type=type(err).__name__, exc_info=True,
            )
