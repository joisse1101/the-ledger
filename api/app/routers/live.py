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
    portal_sessions = await terminal_service.sessions_if_host_running()
    terminal_ids = await terminal_service.link_terminals(sessions, portal_sessions)
    return {
        "sessions": [
            {**item, "terminal_id": terminal_ids[item["session_id"]]} if item["session_id"] in terminal_ids else item
            for item in sessions
        ]
    }
