"""The paged, filterable list of every session."""

from __future__ import annotations

from typing import Annotated, Literal, Optional

from fastapi import APIRouter, Query

from app.schemas.transcripts import SortField, transcript_page_json
from app.services import transcript_service

router = APIRouter()


@router.get("/api/transcripts")
def get_transcripts(
    q: str = "",
    project: Annotated[list[str], Query()] = [],
    version: Annotated[list[str], Query()] = [],
    branch: Annotated[list[str], Query()] = [],
    worktree: Annotated[list[str], Query()] = [],
    range: Optional[str] = None,
    months: Annotated[list[str], Query()] = [],
    status: str = "all",
    flagged_only: bool = False,
    first_project: str = "",
    search_names: bool = False,
    sort: SortField = "updated_at",
    dir: Literal["asc", "desc"] = "desc",
    limit: Annotated[int, Query(ge=1, le=200)] = transcript_service.DEFAULT_PAGE_SIZE,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    result = transcript_service.list_transcripts(
        q, project, version, branch, worktree, sort, dir == "asc", limit, offset,
        range_name=range, months=months, status=status, flagged_only=flagged_only,
        first_project=first_project, search_names=search_names,
    )
    return transcript_page_json(result.page, result.live_ids, result.lineage, result.statuses, result.status_counts)
