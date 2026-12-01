"""Switching a live session's auto-approve."""

from __future__ import annotations

from typing import Annotated, Optional

from fastapi import APIRouter, Header, Request

from app.core.security import is_local
from app.schemas.auto_approve import AutoApproveRequest
from app.schemas.common import SessionId
from app.services import auto_approve_service, terminal_service

router = APIRouter()

DeviceHeader = Annotated[Optional[str], Header(alias="x-ledger-device")]


@router.post("/api/sessions/{session_id}/auto-approve")
def post_auto_approve(
    session_id: SessionId, body: AutoApproveRequest, request: Request, x_ledger_device: DeviceHeader = None
) -> dict:
    # The PC, or a paired device that proved its key while Remote mode is ready; a bare token is refused.
    caller = terminal_service.authorize(is_local(request), x_ledger_device)
    return auto_approve_service.set_enabled(session_id, body.enabled, caller)
