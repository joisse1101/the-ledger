"""The JSON shape of a transcript row in the sessions list."""

from __future__ import annotations

from typing import Literal

from app.domain.lineage import Lineage
from app.domain.transcript_query import Page
from app.repositories import claude_transcripts
from app.schemas.common import iso

SortField = Literal[
    "project", "title", "session_id", "started_at", "updated_at",
    "message_count", "cost", "context", "model", "used_openspec", "version", "git_branch",
    "worktree",
]


_ENDED = {"status": "ended", "status_label": "Ended", "quiet_minutes": None}


def transcript_item(
    transcript: claude_transcripts.ClaudeTranscript,
    live_ids: set[str],
    lineage: Lineage,
    statuses: dict[str, dict] | None = None,
) -> dict:
    item = {
        "session_id": transcript.session_id,
        "project": transcript.project,
        "title": transcript.title,
        "started_at": iso(transcript.started_at),
        "updated_at": iso(transcript.updated_at),
        "message_count": transcript.message_count,
        "cost": transcript.cost,
        "cost_source": transcript.cost_source,
        "unpriced_models": transcript.unpriced_models,
        "cost_state_flagged": transcript.cost_state_flagged,
        "context": transcript.context,
        "model": transcript.model,
        "used_openspec": transcript.used_openspec,
        "version": transcript.version,
        "git_branch": transcript.git_branch,
        "worktree": transcript.worktree,
        "folder": transcript.folder,
        "folder_exists": transcript.folder_exists,
        "live": transcript.session_id in live_ids,
        "parent_session_id": lineage.parent_id(transcript.session_id),
        "subagent_count": lineage.subagent_count(transcript.session_id),
        "child_count": lineage.child_count(transcript.session_id),
    }
    if statuses is not None:
        # The typed status, as the Timeline card shows it; a session the page has no status for is Ended.
        item.update(statuses.get(transcript.session_id) or _ENDED)
    return item


def transcript_page_json(
    page: Page,
    live_ids: set[str],
    lineage: Lineage,
    statuses: dict[str, dict] | None = None,
    status_counts: dict[str, int] | None = None,
) -> dict:
    """The sessions list body; `status_counts` (when given) is the number behind each Status option."""
    body = {
        "items": [transcript_item(t, live_ids, lineage, statuses) for t in page.items],
        "total": page.total,
        "options": page.options,
    }
    if status_counts is not None:
        body["status_counts"] = status_counts
    return body
