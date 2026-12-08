"""The sessions list: filtered, sorted and paged, with each row's live flag."""

from __future__ import annotations

from dataclasses import dataclass

from app import deps
from app.domain import lineage as lineage_domain
from app.domain import transcript_query
from app.repositories import claude_transcripts

DEFAULT_PAGE_SIZE = transcript_query.DEFAULT_PAGE_SIZE


@dataclass(frozen=True)
class TranscriptPage:
    page: transcript_query.Page
    live_ids: set[str]
    lineage: lineage_domain.Lineage


def list_transcripts(
    q: str,
    projects: list[str],
    versions: list[str],
    branches: list[str],
    worktrees: list[str],
    sort: str,
    ascending: bool,
    limit: int,
    offset: int,
    top_level_only: bool = True,
) -> TranscriptPage:
    """`top_level_only` leaves out every session whose parent is still known, so the total and the
    paging count top-level sessions and orphans only; the MCP tool lists every session."""
    transcripts = claude_transcripts.load_transcripts()
    lineage = lineage_domain.Lineage(transcripts, claude_transcripts.load_subagents())
    page = transcript_query.query(
        lineage.top_level(transcripts) if top_level_only else transcripts,
        search=q,
        projects=projects,
        versions=versions,
        branches=branches,
        worktrees=worktrees,
        sort=sort,
        ascending=ascending,
        limit=limit,
        offset=offset,
    )
    return TranscriptPage(page=page, live_ids=deps.live.live_ids(), lineage=lineage)
