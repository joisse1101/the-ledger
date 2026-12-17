"""The session log: the Timeline read, and the writes later changes call (checkpoints, handovers, issues)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional, Sequence

from app import deps
from app.domain import timeline
from app.repositories import claude_transcripts, session_log_store as store
from app.services.errors import InvalidInput, NotFound

_TITLE_FALLBACK = 60


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _stamp() -> str:
    return _now().isoformat()


def _require_session(session_id: str) -> None:
    if not claude_transcripts.load_transcripts([session_id]) and not any(
        item["session_id"] == session_id for item in deps.live.get()
    ):
        raise NotFound(f"Unknown session {session_id}")


def _require_in(value: str, allowed: Sequence[str], name: str) -> None:
    if value not in allowed:
        raise InvalidInput(f"{name} must be one of {', '.join(allowed)}")


def get_timeline(
    range_name: Optional[str] = None,
    months: Sequence[str] = (),
    projects: Sequence[str] = (),
    status: str = "all",
    flagged_only: bool = False,
    now: Optional[datetime] = None,
) -> dict[str, Any]:
    """The Timeline cards, newest activity first, and the number of cards per status."""
    try:
        window = timeline.build_window(range_name, months, now or _now())
        timeline.check_status_filter(status)
    except ValueError as err:
        raise InvalidInput(str(err)) from err
    transcripts = [
        t for t in claude_transcripts.load_transcripts()
        if timeline.in_window(t.updated_at, window) and (not projects or t.project in projects)
    ]
    ids = [t.session_id for t in transcripts]
    live = {item["session_id"]: item for item in deps.live.get()}
    handovers = store.latest_handovers(ids)
    checkpoints = store.checkpoint_stats(ids)
    flags = store.open_flag_counts(ids)
    failures = store.handover_failures(ids)
    cards = [
        timeline.build_card(
            t, live.get(t.session_id), handovers.get(t.session_id),
            (checkpoints.get(t.session_id) or {}).get("latest"),
            (checkpoints.get(t.session_id) or {}).get("count", 0),
            flags.get(t.session_id, 0),
            failures.get(t.session_id),
        )
        for t in transcripts
    ]
    if flagged_only:
        cards = [card for card in cards if card["flag_count"] > 0]
    counts = timeline.count_by_status([card["status"] for card in cards])
    cards = [card for card in cards if timeline.matches_status(card["status"], status)]
    return {
        "cards": cards,
        "counts": counts,
        "range": None if months else (range_name or timeline.DEFAULT_RANGE),
        "months": list(months),
    }


def add_checkpoint(
    session_id: str, summary: str = "", source: str = "ledger", state: str = "ok",
    through_line: Optional[int] = None, error: str = "",
) -> dict[str, Any]:
    _require_session(session_id)
    _require_in(source, store.CHECKPOINT_SOURCES, "source")
    _require_in(state, store.CHECKPOINT_STATES, "state")
    if state == "ok" and not summary.strip():
        raise InvalidInput("A checkpoint needs a summary")
    return store.add_checkpoint(session_id, _stamp(), summary.strip(), source, state, through_line, error)


def list_checkpoints(session_id: str) -> list[dict[str, Any]]:
    _require_session(session_id)
    return store.list_checkpoints(session_id)


def save_handover(session_id: str, text: str, pointer: str = "") -> dict[str, Any]:
    _require_session(session_id)
    if not text.strip():
        raise InvalidInput("A handover needs text")
    return store.add_handover(session_id, _stamp(), pointer, text.strip())


def get_handover(session_id: str) -> dict[str, Any]:
    _require_session(session_id)
    handover = store.latest_handover(session_id)
    if handover is None:
        raise NotFound(f"Session {session_id} has no handover")
    return handover


def _session_facts(session_ids: list[str]) -> dict[str, dict[str, Any]]:
    """The title and status of each linked session, as its Timeline card shows them."""
    if not session_ids:
        return {}
    live = {item["session_id"]: item for item in deps.live.get()}
    handovers = store.latest_handovers(session_ids)
    facts = {}
    for transcript in claude_transcripts.load_transcripts(session_ids):
        card = timeline.build_card(transcript, live.get(transcript.session_id), handovers.get(transcript.session_id), None, 0, 0)
        facts[transcript.session_id] = {"title": card["title"] or transcript.first_prompt[:_TITLE_FALLBACK] or transcript.session_id, "status": card["status"], "status_label": card["status_label"], "project": transcript.project}
    return facts


def _with_links(issues: list[dict[str, Any]]) -> list[dict[str, Any]]:
    links = store.issue_links([issue["id"] for issue in issues])
    facts = _session_facts(sorted({l["session_id"] for group in links.values() for l in group}))
    result = []
    for issue in issues:
        sessions = [
            {
                "session_id": l["session_id"], "role": l["role"], "linked_at": l["linked_at"],
                **facts.get(l["session_id"], {"title": "Unknown session", "status": "ended", "status_label": "Ended", "project": ""}),
            }
            for l in links.get(issue["id"], [])
        ]
        found = [s["session_id"] for s in sessions if s["role"] == "found"]
        result.append({**issue, "sessions": sessions, "found_in": found[0] if found else None})
    return result


def create_issue(
    kind: str, title: str, description: str = "", repo: str = "",
    session_id: Optional[str] = None, issue_url: str = "",
) -> dict[str, Any]:
    _require_in(kind, store.ISSUE_KINDS, "kind")
    if not title.strip():
        raise InvalidInput("An issue needs a title")
    if session_id is not None:
        _require_session(session_id)
    created = _stamp()
    issue = store.create_issue(kind, title.strip(), description.strip(), repo.strip(), created, issue_url)
    if session_id is not None:
        store.link_session(issue["id"], session_id, "found", created)
    return _with_links([issue])[0]


def list_issues(status: Optional[str] = None, session_id: Optional[str] = None) -> list[dict[str, Any]]:
    if status is not None:
        _require_in(status, store.ISSUE_STATUSES, "status")
    return _with_links(store.list_issues(status, session_id))


def _require_issue(issue_id: int) -> dict[str, Any]:
    issue = store.get_issue(issue_id)
    if issue is None:
        raise NotFound(f"Unknown issue {issue_id}")
    return issue


def link_session(issue_id: int, session_id: str, role: str = "working") -> dict[str, Any]:
    _require_issue(issue_id)
    _require_session(session_id)
    _require_in(role, store.LINK_ROLES, "role")
    store.link_session(issue_id, session_id, role, _stamp())
    return _with_links([store.get_issue(issue_id)])[0]


def update_issue(
    issue_id: int, status: Optional[str] = None, issue_url: Optional[str] = None, repo: Optional[str] = None
) -> dict[str, Any]:
    _require_issue(issue_id)
    if status is not None:
        _require_in(status, store.ISSUE_STATUSES, "status")
    store.update_issue(issue_id, _stamp(), status, issue_url, repo)
    return _with_links([store.get_issue(issue_id)])[0]
