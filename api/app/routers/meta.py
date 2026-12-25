"""Snapshot metadata and the manual rescan."""

from __future__ import annotations

from fastapi import APIRouter, Request

from app.core import instance
from app.core.security import is_local
from app.schemas.common import iso
from app.schemas.meta import InstanceInfo
from app.services import (
    handover_service,
    project_init_service,
    project_repo_service,
    prompt_service,
    remote_service,
    snapshot_service,
)

router = APIRouter()


def _instance_info() -> dict:
    # Tests point `instance.REPO_ROOT` elsewhere to stand in for a stable or a dev copy.
    current = instance.current(instance.REPO_ROOT)
    return InstanceInfo(role=current.role, version=current.version, commit=current.commit).model_dump()


@router.get("/api/meta")
async def get_meta(request: Request) -> dict:
    return {
        "instance": _instance_info(),
        "refreshed_at": iso(snapshot_service.refreshed_at()),
        "is_local": is_local(request),
        "remote_mode": remote_service.remote_mode_status(),
        "relay_hook_seen": prompt_service.auto_approve_available(),
        # Only the page on this PC offers the command; another device learns nothing about this PC's files.
        "handover_command_installed": is_local(request) and handover_service.command_installed(),
    }


@router.post("/api/refresh")
def post_refresh() -> dict:
    # Repo counts and init statuses are fetched lazily by GET /api/projects/repos and /init-status;
    # dropping the caches makes the next read hit git, gh and the init check, and keeps a failing
    # one from failing the rescan.
    project_repo_service.clear_cache()
    project_init_service.clear_cache()
    return {"refreshed_at": iso(snapshot_service.rescan())}
