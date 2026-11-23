"""The live sessions list."""

from __future__ import annotations

from fastapi import APIRouter, Request
from starlette.concurrency import run_in_threadpool

from app.core.security import is_local
from app.services import prompt_service, terminal_service

router = APIRouter()


@router.get("/api/live")
async def get_live(request: Request) -> dict:
    sessions = await run_in_threadpool(prompt_service.live_with_prompts, is_local(request))
    portal_ids = await terminal_service.running_session_ids()
    return {
        "sessions": [
            {**item, "terminal_id": item["session_id"]} if item["session_id"] in portal_ids else item
            for item in sessions
        ]
    }
