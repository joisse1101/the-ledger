"""The sessions list: filtered, sorted and paged, with each row's live flag."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Optional, Sequence

from app import deps
from app.domain import lineage as lineage_domain
from app.domain import transcript_query
from app.domain import timeline
from app.repositories import claude_transcripts, session_log_store
from app.services.errors import InvalidInput

DEFAULT_PAGE_SIZE = transcript_query.DEFAULT_PAGE_SIZE


@dataclass(frozen=True)
class TranscriptPage:
    page: transcript_query.Page
    live_ids: set[str]
    lineage: lineage_domain.Lineage
    # Typed status per session id (status, status_label, quiet_minutes) for the rows of this page.
    statuses: dict[str, dict[str, Any]] = field(default_factory=dict)


def _statuses(session_ids: Sequence[str]) -> dict[str, dict[str, Any]]:
    live = {item["session_id"]: item for item in deps.live.get()}
    handovers = session_log_store.latest_handovers(list(session_ids))
    out = {}
    for session_id in session_ids:
        status, label, quiet = timeline.session_status(live.get(session_id), handovers.get(session_id))
        out[session_id] = {"status": status, "status_label": label, "quiet_minutes": quiet}
    return out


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
    range_name: Optional[str] = None,
    months: Sequence[str] = (),
    status: str = "all",
    flagged_only: bool = False,
) -> TranscriptPage:
    """`top_level_only` leaves out every session whose parent is still known, so the total and the
    paging count top-level sessions and orphans only; the MCP tool lists every session."""
    transcripts = claude_transcripts.load_transcripts()
    lineage = lineage_domain.Lineage(transcripts, claude_transcripts.load_subagents())
    candidates = lineage.top_level(transcripts) if top_level_only else transcripts
    statuses: dict[str, dict[str, Any]] = {}
    try:
        timeline.check_status_filter(status)
        if range_name or months:
            window = timeline.build_window(range_name, months, datetime.now(timezone.utc))
            candidates = [t for t in candidates if timeline.in_window(t.updated_at, window)]
    except ValueError as err:
        raise InvalidInput(str(err)) from err
    if status != "all" or flagged_only:
        # Status and flags need a lookup per candidate, so they run only when asked for.
        ids = [t.session_id for t in candidates]
        statuses = _statuses(ids)
        flags = session_log_store.open_flag_counts(ids) if flagged_only else {}
        candidates = [
            t for t in candidates
            if timeline.matches_status(statuses[t.session_id]["status"], status)
            and (not flagged_only or flags.get(t.session_id, 0) > 0)
        ]
    page = transcript_query.query(
        candidates,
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
    page_statuses = _statuses([t.session_id for t in page.items])
    return TranscriptPage(page=page, live_ids=deps.live.live_ids(), lineage=lineage, statuses=page_statuses)
