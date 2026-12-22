"""The repos Write an issue can file into."""

from __future__ import annotations

from fastapi import APIRouter

from app.schemas.repo_targets import target_json
from app.services import repo_target_service

router = APIRouter()


@router.get("/api/repo-targets")
def get_repo_targets() -> dict:
    # No parameters on purpose: the folders offered are the known projects', never a request's.
    return {"targets": [target_json(t) for t in repo_target_service.list_targets()]}
