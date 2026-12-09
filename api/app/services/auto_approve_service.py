"""Switching auto-approve for one live session."""

from __future__ import annotations

import logging

from app import deps
from app.core.log_context import log_event
from app.domain.terminal_tickets import LOCAL_BOUND
from app.services.errors import NotFound

logger = logging.getLogger(__name__)


def set_enabled(session_id: str, enabled: bool, caller: str = LOCAL_BOUND) -> dict:
    """Switch the session's auto-approve and, when turning it on, approve what is already waiting.

    `caller` is `local` for the PC, else the paired device's id; the device is recorded as the owner.

    The flag is set before the pending prompts are scanned; request_decision() registers a prompt
    before it checks the flag. Whichever order a racing prompt and this switch land in, one side
    approves it, and the other finds it already answered.
    """
    if not deps.live.is_live_now(session_id):
        raise NotFound("this session is not live")
    owner = None if caller == LOCAL_BOUND else caller
    deps.decisions.set_auto_approve(session_id, enabled, owner)
    log_event(logger, logging.INFO, "auto_approve.set", "Auto-approve was switched", session=session_id, enabled=enabled)
    if enabled:
        deps.decisions.approve_pending(session_id)
    return {"auto_approve": deps.decisions.auto_approve_enabled(session_id)}
