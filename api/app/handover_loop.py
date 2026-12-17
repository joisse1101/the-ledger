"""The handover timer: checks every minute for sessions that have been Your turn long enough."""

from __future__ import annotations

import asyncio
import logging
from typing import Callable

from app.core.log_context import log_event
from app.services import handover_service

logger = logging.getLogger(__name__)

TICK_SECONDS = 60


async def handover_loop(
    tick: float = TICK_SECONDS,
    run: Callable[[], object] = handover_service.run_due,
) -> None:
    """Run the writer every `tick` seconds. It decides itself which sessions are due, so a restart never
    spends plan usage at once on sessions that were already handed over. A failed run never ends the loop."""
    while True:
        await asyncio.sleep(tick)
        try:
            await asyncio.to_thread(run)
        except Exception as err:
            log_event(
                logger, logging.ERROR, "handover.run_failed", "The handover run failed",
                error_type=type(err).__name__, exc_info=True,
            )
