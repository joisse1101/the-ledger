"""The likely continuation of each Waiting handover, worked out when follow-ups are read. Reads only: nothing is
stored, and a fixed number of queries serves a list of any length."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional, Sequence

from app.core import headless
from app.domain import continuation, follow_up_trace as trace_rules, session_naming
from app.repositories import claude_transcripts
from app.repositories.db import history


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def _instant(value: str) -> datetime:
    return _utc(datetime.fromisoformat(value.replace("Z", "+00:00")))


def _refused(events: Sequence[dict[str, Any]]) -> frozenset[str]:
    """The sessions the user said no to, and those the Ledger found and the user undid. A link made by hand and
    undone is not among them, so that session is suggested again."""
    return frozenset(
        e["session_id"] for e in events
        if (e["kind"] == trace_rules.DISMISSED and not e["undone_at"])
        or (e["kind"] == trace_rules.PICKED_UP and e["undone_at"])
    )


def _last_edited(files: dict[str, Optional[str]], shared: frozenset[str]) -> str:
    """The name, without folders, of the shared file edited last."""
    path = max(sorted(shared), key=lambda p: _instant(files[p]).timestamp() if files[p] else float("-inf"))
    return path.rsplit("/", 1)[-1]


def suggestions(
    follow_ups: Sequence[dict[str, Any]], events: dict[int, list[dict[str, Any]]]
) -> dict[int, dict[str, Any]]:
    """`{session_id, title, started_at, shared_file, shared_count}` per follow-up id that has one: only a Waiting
    handover can. `events` holds every event of each follow-up, undone ones included."""
    waiting = {}  # follow-up id -> its newest handover written that counts
    for follow_up in follow_ups:
        if follow_up["kind"] != trace_rules.HANDOVER or follow_up["status"] != trace_rules.WAITING:
            continue
        written = [
            e for e in trace_rules.counting(events.get(follow_up["id"], []))
            if e["kind"] == trace_rules.HANDOVER_WRITTEN and e["session_id"]
        ]
        if written:
            waiting[follow_up["id"]] = written[-1]
    edits = history.shared_edits(sorted({e["session_id"] for e in waiting.values()}))
    if not edits:
        return {}
    wanted = set(edits) | {other for others in edits.values() for other in others}
    transcripts = {t.session_id: t for t in claude_transcripts.load_transcripts(sorted(wanted))}
    found = {}
    for follow_up in follow_ups:
        written = waiting.get(follow_up["id"])
        if written is None or written["session_id"] not in edits:
            continue
        own = transcripts.get(written["session_id"])
        others = edits[written["session_id"]]
        candidates = [
            continuation.Candidate(
                session_id, t.project, _utc(t.started_at) if t.started_at else None, frozenset(others[session_id]),
                is_child=bool(t.parent_session_id) and t.parent_session_id != session_id,
            )
            for session_id, t in ((i, transcripts.get(i)) for i in others)
            if t is not None and not headless.is_headless_cwd(t.cwd)
        ]
        match = continuation.best_match(
            continuation.Handover(
                written["session_id"],
                # The session's row names the repo's project, also for a session in a worktree of it.
                own.project if own is not None else follow_up["project"],
                _instant(written["created_at"]),
                frozenset().union(*others.values()),
                _refused(events.get(follow_up["id"], [])),
            ),
            candidates,
        )
        if match is None:
            continue
        transcript = transcripts[match.session_id]
        found[follow_up["id"]] = {
            "session_id": match.session_id,
            "title": session_naming.title_of(transcript, match.session_id),
            "started_at": _utc(transcript.started_at).isoformat(),
            "shared_file": _last_edited(others[match.session_id], match.shared),
            "shared_count": len(match.shared),
        }
    return found
