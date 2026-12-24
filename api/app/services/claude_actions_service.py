"""What the Claude actions (Summarise, Write handover) may do for a session now: the status they depend
on, the reason when they are off, and the estimate routes' shared gate.

The status rules live in `domain/session_status.py` (`claude_call_block_reason`); this module only
finds a session's status and applies them. Nothing here calls Claude.
"""

from __future__ import annotations

from typing import Any, Callable, Optional

from app.domain.session_status import claude_call_block_reason
from app.repositories import claude_transcripts
from app.services import (
    checkpoint_service, claude_run_service, handover_point, handover_service, session_log_service,
)
from app.services.errors import Conflict, EstimateFailed, NotFound

# `options` are what one action takes besides the session: a handover's `note` and `point`.
PLANNERS: dict[str, Callable[..., dict[str, Any]]] = {
    "summarise": lambda session_id: checkpoint_service.plan(session_id),
    "handover": lambda session_id, **options: handover_service.plan(session_id, **options),
}


def require_allowed(session_id: str) -> None:
    """NotFound for an unknown session; Conflict with the reason when the status turns the actions off."""
    if not claude_transcripts.load_transcripts([session_id]):
        raise NotFound(f"Unknown session {session_id}")
    reason = claude_call_block_reason(session_log_service.status_of(session_id))
    if reason:
        raise Conflict(reason)


def estimate(action: str, session_id: str, **options: Any) -> dict[str, Any]:
    """The estimate for one action on one session, after the availability gate. No Claude call."""
    require_allowed(session_id)
    return PLANNERS[action](session_id, **options)


def handover_run(session_id: str) -> Optional[dict[str, Any]]:
    """The session's handover run, running or ended, or None when this server knows of none (never started, the
    server restarted, or a later summary run took its place). NotFound for an unknown session."""
    session_log_service.require_session(session_id)
    run = claude_run_service.get(session_id)
    return run if run is not None and run["action"] == "handover" else None


def _summarise_run(session_id: str) -> dict[str, Any]:
    checkpoint = checkpoint_service.run(session_id)
    if checkpoint["state"] == "failed":
        raise Conflict(checkpoint["error"])
    return {"checkpoint": checkpoint}


# What a confirmed run does and which model it uses, by action.
RUNNERS: dict[str, tuple[str, Callable[..., dict[str, Any]]]] = {
    "summarise": (checkpoint_service.MODEL, _summarise_run),
    "handover": (handover_service.MODEL, lambda session_id, **options: handover_service.run(session_id, **options)),
}


def _handover_request(note: str = "", point: Optional[handover_point.Point] = None) -> dict[str, Any]:
    """A handover's `note` and `point` as the run answers them: the point as it was sent, or None."""
    sent = None
    if point is not None:
        if point.message_index is not None:
            sent = {"message_index": point.message_index}
        elif point.checkpoint_id is not None:
            sent = {"checkpoint_id": point.checkpoint_id}
        else:
            sent = {"started": True}
    return {"note": note, "point": sent}


def start(action: str, session_id: str, **options: Any) -> dict[str, Any]:
    """Start one confirmed run on a thread and return its running state. The status is checked again here
    (NotFound, or Conflict with the reason), then Conflict "Already running." for a run in flight. The caller
    has checked `confirmed` and that the request is from this machine."""
    require_allowed(session_id)
    model, runner = RUNNERS[action]
    try:
        input_tokens: Optional[int] = PLANNERS[action](session_id, **options)["input_tokens"]
    except EstimateFailed:
        input_tokens = None  # the run reads the transcript itself and reports its own failure
    return claude_run_service.start(
        session_id, action, model, lambda: runner(session_id, **options), input_tokens=input_tokens,
        request=_handover_request(**options) if action == "handover" else None,
    )
