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
from app.services import session_links, session_log_service
from app.services.errors import InvalidInput

DEFAULT_PAGE_SIZE = transcript_query.DEFAULT_PAGE_SIZE


@dataclass(frozen=True)
class TranscriptPage:
    page: transcript_query.Page
    live_ids: set[str]
    lineage: lineage_domain.Lineage
    # Typed status (status, status_label, quiet_minutes), handover, follow-up links and flag count per session
    # id, for the rows of this page.
    statuses: dict[str, dict[str, Any]] = field(default_factory=dict)
    # Sessions behind each Status option (all, ongoing, handed-over, ended): the Status filter is ignored,
    # every other filter is applied.
    status_counts: dict[str, int] = field(default_factory=dict)


def _statuses(
    session_ids: Sequence[str], folders: Optional[dict[str, tuple[str, str]]] = None
) -> dict[str, dict[str, Any]]:
    """Each row's status and handover. `folders` is `(cwd, start folder)` per session id."""
    live = {item["session_id"]: item for item in deps.live.get()}
    handovers = session_log_store.latest_handovers(list(session_ids))
    out = {}
    for session_id in session_ids:
        status, label, quiet = timeline.session_status(live.get(session_id), handovers.get(session_id))
        handover = handovers.get(session_id)
        out[session_id] = {
            "status": status, "status_label": label, "quiet_minutes": quiet,
            # The row's handover (its file, follow-up and resume prompt) for the handed-over row actions.
            "handover": (
                session_log_service.handover_view(handover, *(folders or {}).get(session_id, ("", "")))
                if handover else None
            ),
        }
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
    first_project: str = "",
    search_names: bool = False,
) -> TranscriptPage:
    """`top_level_only` leaves out every session whose parent is still known, so the total and the
    paging count top-level sessions and orphans only; the MCP tool lists every session."""
    transcripts = claude_transcripts.load_transcripts()
    lineage = lineage_domain.Lineage(transcripts, claude_transcripts.load_subagents())
    candidates = lineage.top_level(transcripts) if top_level_only else transcripts
    try:
        status = timeline.check_status_filter(status)
        if range_name or months:
            window = timeline.build_window(range_name, months, datetime.now(timezone.utc))
            candidates = [t for t in candidates if timeline.in_window(t.updated_at, window)]
    except ValueError as err:
        raise InvalidInput(str(err)) from err
    ids = [t.session_id for t in candidates]
    statuses = _statuses(ids, {t.session_id: (t.cwd, t.folder or t.cwd) for t in candidates})
    flags: dict[str, int] = {}
    if flagged_only:
        flags = session_log_store.open_flag_counts(ids)
        candidates = [t for t in candidates if flags.get(t.session_id, 0) > 0]
    matched = transcript_query.filter_transcripts(
        candidates, search=q, projects=projects, versions=versions, branches=branches, worktrees=worktrees,
        search_names=search_names,
    )
    status_counts = timeline.count_by_filter([statuses[t.session_id]["status"] for t in matched])
    candidates = [t for t in candidates if timeline.matches_status(statuses[t.session_id]["status"], status)]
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
        first_project=first_project,
        search_names=search_names,
    )
    page_ids = [t.session_id for t in page.items]
    links = session_links.session_links(page_ids)
    if not flagged_only:  # else already counted, for every candidate
        flags = session_log_store.open_flag_counts(page_ids)
    page_statuses = {
        sid: {**statuses[sid], "follow_up": links[sid], "flag_count": flags.get(sid, 0)} for sid in page_ids
    }
    return TranscriptPage(
        page=page, live_ids=deps.live.live_ids(), lineage=lineage, statuses=page_statuses, status_counts=status_counts
    )
