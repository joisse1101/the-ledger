"""Dashboard settings: readable and changeable only from the machine running the app."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from app.core.security import is_local
from app.schemas.settings import SettingsRequest, settings_body
from app.services import settings_service

router = APIRouter()


def _require_local(request: Request) -> None:
    # A valid token lets another device read the dashboard, never its settings.
    if not is_local(request):
        raise HTTPException(status_code=403, detail="settings require a local request")


def _current() -> dict:
    return settings_body(
        settings_service.get_worktree_folders(),
        settings_service.get_scratch_folders(),
        settings_service.get_max_projects(),
        settings_service.get_afk_minutes(),
        settings_service.get_break_minutes(),
        settings_service.get_remote_mode_hours(),
        settings_service.get_terminal_max_sessions(),
        settings_service.get_quiet_minutes(),
        settings_service.get_checkpoint_hours(),
        settings_service.get_handover_minutes(),
    )


@router.get("/api/settings")
def get_settings(request: Request) -> dict:
    _require_local(request)
    return _current()


@router.put("/api/settings")
def put_settings(body: SettingsRequest, request: Request) -> dict:
    _require_local(request)
    max_projects = body.widget.max_projects if body.widget else None
    afk_minutes = body.widget.afk_minutes if body.widget else None
    break_minutes = body.widget.break_minutes if body.widget else None
    remote_hours = body.remote.duration_hours if body.remote else None
    terminal_max_sessions = body.terminals.max_sessions if body.terminals else None
    quiet_minutes = body.session_status.quiet_minutes if body.session_status else None
    checkpoint_hours = body.checkpoints.interval_hours if body.checkpoints else None
    handover_minutes = body.handover.after_minutes if body.handover else None
    settings_service.save_settings(
        body.worktree_folders,
        max_projects,
        afk_minutes,
        break_minutes,
        remote_hours,
        body.scratch_folders,
        terminal_max_sessions,
        quiet_minutes,
        checkpoint_hours,
        handover_minutes,
    )
    return _current()
