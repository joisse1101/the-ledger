"""Pending tool-permission prompts relayed from live sessions."""

from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Request

from app.core.security import is_local
from app.schemas.common import SESSION_ID_PATTERN, SessionId
from app.schemas.decisions import DecisionAnswer, DecisionRequest
from app.services import decision_service, prompt_service

router = APIRouter()

DISCONNECT_POLL_SECONDS = 0.5


async def _wait_for_disconnect(request: Request) -> None:
    while not await request.is_disconnected():
        await asyncio.sleep(DISCONNECT_POLL_SECONDS)


async def _register_portal(session_id: str, body: DecisionRequest, request: Request) -> dict:
    """A portal prompt has no timeout, so the held request would outlive a host that stopped
    waiting (Stop, end, process death). Watch for the disconnect and cancel the wait, which
    removes the prompt."""
    wait = asyncio.ensure_future(prompt_service.register(session_id, body.tool_name, body.tool_input, True))
    gone = asyncio.ensure_future(_wait_for_disconnect(request))
    try:
        await asyncio.wait({wait, gone}, return_when=asyncio.FIRST_COMPLETED)
    finally:
        gone.cancel()
        wait.cancel()  # a no-op once answered; otherwise this runs the prompt's own cleanup
    if wait.cancelled() or not wait.done():
        await asyncio.gather(wait, return_exceptions=True)
        return {"decision": None}
    return wait.result()


@router.post("/api/sessions/{session_id}/decisions")
async def post_decision(session_id: SessionId, body: DecisionRequest, request: Request) -> dict:
    """Called by the relay hook only. Registers the prompt and holds the request until it is
    answered, cleared or the wait elapses - `{decision: null}` then, and the hook prints nothing."""
    # The hook runs on this machine; a remote device has no business registering prompts (a forged
    # one could then be "answered" as if it were real).
    if not is_local(request):
        raise HTTPException(status_code=403, detail="registering a prompt requires a local request")
    if body.portal:
        return await _register_portal(session_id, body, request)
    return await prompt_service.register(session_id, body.tool_name, body.tool_input)


@router.get("/api/sessions/{session_id}/pending-decision")
def get_pending_decision(session_id: SessionId, request: Request) -> dict:
    return {"pending_decision": prompt_service.pending_for(session_id, is_local(request))}


@router.post("/api/sessions/{session_id}/decisions/{prompt_id}/answer")
def post_decision_answer(
    session_id: SessionId,
    prompt_id: Annotated[str, Path(pattern=SESSION_ID_PATTERN)],
    body: DecisionAnswer,
    request: Request,
) -> dict:
    # Token and CSRF header were already checked by the middleware; Remote mode is the extra gate
    # for another device.
    if not prompt_service.can_see(is_local(request)):
        raise HTTPException(status_code=403, detail="Remote mode is off")
    decision_service.answer_prompt(session_id, prompt_id, body.decision, body.answers, body.reason, body.always)
    return {"answered": prompt_id}
