"""The `follow_up` links of session payloads: where each session's work went and where it came from. Reads only."""

from __future__ import annotations

from typing import Any, Sequence

from app import deps
from app.domain import follow_up_trace as trace_rules, session_naming
from app.repositories import claude_transcripts, session_log_store as store


def _titles(session_ids: list[str]) -> dict[str, dict[str, Any]]:
    """The title of each session as it is now, from its transcript, else from the live list. A deleted session is
    left out."""
    if not session_ids:
        return {}
    titles = {
        t.session_id: {"title": session_naming.title_of(t, t.session_id)}
        for t in claude_transcripts.load_transcripts(session_ids)
    }
    # A session with no transcript yet is still there while it is live.
    for item in deps.live.get():
        if item["session_id"] in session_ids:
            titles.setdefault(item["session_id"], {"title": item.get("title") or item["session_id"]})
    return titles


def session_links(session_ids: Sequence[str]) -> dict[str, dict[str, Any]]:
    """The `follow_up` of each session's payload, `{waiting, continued_in, continues}`, with an entry for every
    id. `waiting` is `{id, title}` of the Waiting follow-up of its latest handover; the other two are as
    `follow_up_trace.linked_session` gives them. Takes a fixed number of queries, however many ids. Reads only."""
    ids = list(session_ids)
    handovers = {
        session_id: handover for session_id, handover in store.latest_handovers(ids).items()
        if handover["follow_up_id"]
    }
    events = store.list_events(sorted(
        {h["follow_up_id"] for h in handovers.values()} | set(store.handover_follow_ups_continued_by(ids))
    ))
    # Per session, only the follow-ups that can concern it, so a long list stays cheap to work through.
    named: dict[str, set[int]] = {}
    for follow_up_id, follow_up_events in events.items():
        for event in follow_up_events:
            if event["kind"] in trace_rules.CONTINUING_KINDS:
                named.setdefault(event["session_id"], set()).add(follow_up_id)
    found = {}
    for session_id in ids:
        handover = handovers.get(session_id)
        relevant = set(named.get(session_id, ()))
        if handover:
            relevant.add(handover["follow_up_id"])
        found[session_id] = trace_rules.session_link_events(
            session_id, handover, {i: events.get(i, []) for i in sorted(relevant)}
        )
    facts = _titles(sorted({event["session_id"] for pair in found.values() for event in pair if event}))
    links = {}
    for session_id, (continued_in, continues) in found.items():
        handover = handovers.get(session_id)
        waiting = handover is not None and handover["follow_up_status"] == trace_rules.WAITING
        links[session_id] = {
            "waiting": (
                {"id": handover["follow_up_id"], "title": handover["follow_up_title"]} if waiting else None
            ),
            "continued_in": trace_rules.linked_session(continued_in, facts),
            "continues": trace_rules.linked_session(continues, facts),
        }
    return links
