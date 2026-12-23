"""The session log: the Timeline read, and the writes later changes call (checkpoints, handovers, issues)."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional, Sequence

from app import deps
from app.domain import issue_trace, timeline
from app.repositories import checkpoint_flag_store, claude_transcripts, message_flag_store, note_store, session_log_store as store
from app.services import claude_run_service, handover_files
from app.services.errors import Conflict, InvalidInput, NotFound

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


require_session = _require_session  # for services that take a session id (a live or a stored session passes)


def _require_in(value: str, allowed: Sequence[str], name: str) -> None:
    if value not in allowed:
        raise InvalidInput(f"{name} must be one of {', '.join(allowed)}")


def status_of(session_id: str) -> Optional[str]:
    """The session's typed status as the Timeline card shows it, or None when it cannot be read."""
    live = next((i for i in deps.live.get() if i["session_id"] == session_id), None)
    return timeline.session_status(live, store.latest_handover(session_id))[0]


def get_timeline(
    range_name: Optional[str] = None,
    months: Sequence[str] = (),
    projects: Sequence[str] = (),
    status: str = "all",
    flagged_only: bool = False,
    now: Optional[datetime] = None,
) -> dict[str, Any]:
    """The Timeline cards, newest activity first, the number of cards per status and per Status option."""
    try:
        window = timeline.build_window(range_name, months, now or _now())
        status = timeline.check_status_filter(status)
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
    issues = store.latest_issues(ids)
    failures = store.handover_failures(ids)
    ok_times = store.latest_ok_checkpoint_times(ids)
    handover_issues = store.handover_issues_of(ids)
    cards = [
        timeline.build_card(
            t, live.get(t.session_id), handovers.get(t.session_id),
            (checkpoints.get(t.session_id) or {}).get("latest"),
            (checkpoints.get(t.session_id) or {}).get("count", 0),
            flags.get(t.session_id, 0),
            failures.get(t.session_id),
            ok_times.get(t.session_id),
            issues.get(t.session_id),
            handover_view(handovers[t.session_id], t.cwd) if t.session_id in handovers else None,
            handover_issues.get(t.session_id),
        )
        for t in transcripts
    ]
    for card in cards:
        card["claude"]["run"] = claude_run_service.get(card["session_id"])
    if flagged_only:
        cards = [card for card in cards if card["flag_count"] > 0]
    statuses = [card["status"] for card in cards]
    counts = timeline.count_by_status(statuses)
    status_counts = timeline.count_by_filter(statuses)
    cards = [card for card in cards if timeline.matches_status(card["status"], status)]
    return {
        "cards": cards,
        "counts": counts,
        "status_counts": status_counts,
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


def save_handover(
    session_id: str, text: str, pointer: str = "", message_count: Optional[int] = None
) -> dict[str, Any]:
    _require_session(session_id)
    if not text.strip():
        raise InvalidInput("A handover needs text")
    return store.add_handover(session_id, _stamp(), pointer, text.strip(), message_count)


def _issue_of(handover: dict[str, Any]) -> Optional[dict[str, Any]]:
    if not handover.get("issue_id"):
        return None
    return {"id": handover["issue_id"], "title": handover["issue_title"], "status": handover["issue_status"]}


def handover_view(handover: dict[str, Any], cwd: str) -> dict[str, Any]:
    """What a card shows of a handover: when it was written, its file, its issue (None when it has none, so
    the card can offer Retry creating the issue), and its resume prompt or the reason there is none."""
    prompt, reason = handover_files.resume_prompt(cwd, handover)
    resolved = handover.get("issue_status") == "closed"
    return {
        "created_at": handover["created_at"], "pointer": handover["pointer"],
        "issue": _issue_of(handover), "issue_failed": not handover.get("issue_id"),
        "resume_prompt": None if resolved else prompt,
        "resume_prompt_reason": "" if resolved else reason,
    }


def _cwd_of(session_id: str) -> str:
    transcript = next(iter(claude_transcripts.load_transcripts([session_id])), None)
    return (transcript.cwd if transcript is not None else "") or deps.live.cwd_for(session_id) or ""


def _handover_trace_of(issue_id: int) -> Optional[dict[str, Any]]:
    """The one-line trace of a handover issue for the session card: when the handover was written and, once
    it was taken up, which session carries it and since when. None when the issue has no trace."""
    try:
        trace = get_issue(issue_id)["trace"]
    except NotFound:
        return None
    if not trace:
        return None
    events = trace["events"]
    written = next((e for e in events if e["label_kind"] == "handover_written"), None)
    taken = [e for e in events if e["label_kind"] in ("resumed", "linked") and e["session_id"]]
    carrier = taken[-1] if taken else None
    return {
        "written_at": written["at"] if written else None,
        "resumed_in": {"session_id": carrier["session_id"], "title": carrier["session_title"]} if carrier else None,
        "resumed_at": carrier["at"] if carrier else None,
    }


def handover_summary(session_id: str) -> dict[str, Any]:
    """A session's latest handover as a card shows it, and the handover issue it writes or carries (both None
    when it has none): what the session card needs for Copy resume prompt and its issue line. It also holds
    the session's typed status and flag count (the card's header) and the issue's one-line trace."""
    handover = store.latest_handover(session_id)
    live = next((item for item in deps.live.get() if item["session_id"] == session_id), None)
    status, label, quiet = timeline.session_status(live, handover)
    issue = store.handover_issues_of([session_id]).get(session_id)
    return {
        "handover": handover_view(handover, _cwd_of(session_id)) if handover else None,
        "handover_issue": issue,
        "handover_trace": _handover_trace_of(issue["id"]) if issue else None,
        "status": status, "status_label": label, "quiet_minutes": quiet,
        "flag_count": store.open_flag_counts([session_id]).get(session_id, 0),
    }


def get_handover(session_id: str, pointer: str = "") -> dict[str, Any]:
    """The latest handover, or (with `pointer`) the one saved under that file name."""
    _require_session(session_id)
    handover = store.handover_by_pointer(session_id, pointer) if pointer else store.latest_handover(session_id)
    if handover is None:
        raise NotFound(f"Session {session_id} has no handover")
    return {**handover, **handover_view(handover, _cwd_of(session_id))}


def _session_facts(session_ids: list[str]) -> dict[str, dict[str, Any]]:
    """The title and status of each linked session, as its Timeline card shows them."""
    if not session_ids:
        return {}
    live = {item["session_id"]: item for item in deps.live.get()}
    handovers = store.latest_handovers(session_ids)
    facts = {}
    for transcript in claude_transcripts.load_transcripts(session_ids):
        card = timeline.build_card(transcript, live.get(transcript.session_id), handovers.get(transcript.session_id), None, 0, 0)
        facts[transcript.session_id] = {"title": card["title"] or transcript.first_prompt[:_TITLE_FALLBACK] or transcript.session_id, "status": card["status"], "status_label": card["status_label"], "project": transcript.project, "exists": True, "folder": transcript.folder, "folder_exists": transcript.folder_exists}
    for session_id in session_ids:  # a session with no transcript yet is still there while it is live
        if session_id not in facts and session_id in live:
            item = live[session_id]
            facts[session_id] = {"title": item.get("title") or session_id, "status": item["status"], "status_label": item["status_label"], "project": item["project"], "exists": True, **_folder_facts(item.get("cwd"))}
    return facts


def _folder_facts(cwd: Optional[str]) -> dict[str, Any]:
    """A live session's folder, as the registry reports it, and whether it is still there, for Copy resume
    command. A session with a transcript reports `ClaudeTranscript.folder` instead."""
    return {"folder": cwd or "", "folder_exists": bool(cwd) and Path(cwd).is_dir()}


def _message_item(flag: dict[str, Any], session_deleted: bool, session_title: Optional[str]) -> dict[str, Any]:
    return {
        "type": "message", "flag_id": flag["id"], "session_id": flag["session_id"],
        "message_index": flag["message_index"], "role": flag["role"], "kind": flag["kind"],
        "message_at": flag["message_at"], "excerpt": flag["excerpt"], "note": flag["note"],
        "evidence_note": flag["evidence_note"], "flagged_at": flag["created_at"], "added_at": flag["updated_at"],
        "session_deleted": session_deleted, "session_title": session_title,
    }


def _checkpoint_item(flag: dict[str, Any], session_deleted: bool, session_title: Optional[str]) -> dict[str, Any]:
    return {
        "type": "checkpoint", "flag_id": flag["id"], "session_id": flag["session_id"],
        "checkpoint_id": flag["checkpoint_id"], "row_kind": checkpoint_flag_store.row_kind(flag), "row_at": flag["row_at"],
        "excerpt": flag["excerpt"], "note": flag["note"], "evidence_note": flag["evidence_note"],
        "flagged_at": flag["created_at"], "added_at": flag["updated_at"],
        "session_deleted": session_deleted, "session_title": session_title,
    }


def _handover_item(event: dict[str, Any], session_deleted: bool, session_title: Optional[str]) -> dict[str, Any]:
    """A handover as evidence: the same item shape, kind `handover`, with the file name. It reads from the
    event, which keeps the session title and file name, so it stays when the session is deleted."""
    return {
        "type": "handover", "flag_id": None, "event_id": event["id"], "session_id": event["session_id"],
        "excerpt": "", "note": "", "evidence_note": "", "file": event["pointer"],
        "flagged_at": event["created_at"], "added_at": event["created_at"],
        "session_deleted": session_deleted, "session_title": session_title or event["session_title"],
    }


def _evidence(issue_ids: list[int], events: dict[int, list[dict[str, Any]]]) -> dict[int, list[dict[str, Any]]]:
    """Each issue's evidence items, oldest added first. Other kinds of evidence join `groups` here."""
    handovers = {
        issue_id: [e for e in rows if e["kind"] == issue_trace.HANDOVER_WRITTEN] for issue_id, rows in events.items()
    }
    groups = [
        (message_flag_store.list_by_issues(issue_ids), _message_item),
        (checkpoint_flag_store.list_by_issues(issue_ids), _checkpoint_item),
        ({k: v for k, v in handovers.items() if v}, _handover_item),
    ]
    session_ids = sorted({row["session_id"] for group, _ in groups for rows in group.values() for row in rows})
    titles = {
        t.session_id: t.title or t.first_prompt[:_TITLE_FALLBACK] or t.session_id
        for t in (claude_transcripts.load_transcripts(session_ids) if session_ids else [])
    }
    known = set(titles)
    live = {item["session_id"] for item in deps.live.get()}
    gone = {session_id for session_id in session_ids if session_id not in known and session_id not in live}
    evidence: dict[int, list[dict[str, Any]]] = {issue_id: [] for issue_id in issue_ids}
    for group, build in groups:
        for issue_id, rows in group.items():
            evidence[issue_id].extend(build(row, row["session_id"] in gone, titles.get(row["session_id"])) for row in rows)
    for items in evidence.values():
        items.sort(key=lambda item: item["added_at"])
    return evidence


def _resume_of(events: list[dict[str, Any]]) -> Optional[dict[str, Any]]:
    """The latest handover of a handover issue as a card shows it (file, resume prompt or why there is none),
    with the session that wrote it. None when the handover row is gone with its session."""
    last = next((e for e in reversed(events) if e["kind"] == issue_trace.HANDOVER_WRITTEN), None)
    if last is None:
        return None
    session_id = last["session_id"]
    handover = store.handover_by_pointer(session_id, last["pointer"]) if last["pointer"] else store.latest_handover(session_id)
    if handover is None:
        return None
    # The last cwd, not the start folder: the handover file was saved in that folder's project memory.
    return {"session_id": session_id, **handover_view(handover, _cwd_of(session_id))}


def _with_links(issues: list[dict[str, Any]]) -> list[dict[str, Any]]:
    ids = [issue["id"] for issue in issues]
    links = store.issue_links(ids)
    events = store.list_events(ids)
    event_sessions = {e["session_id"] for rows in events.values() for e in rows if e["session_id"]}
    facts = _session_facts(sorted({l["session_id"] for group in links.values() for l in group} | event_sessions))
    evidence = _evidence(ids, events)
    notes = note_store.list_by_issues(ids)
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
        issue_events = events.get(issue["id"], [])
        handover_issue = issue_trace.is_handover_issue(issue_events)
        first_handover = next((e for e in issue_events if e["kind"] == issue_trace.HANDOVER_WRITTEN), None)
        items = evidence[issue["id"]]
        issue_notes = notes.get(issue["id"], [])
        origin = next((n for n in issue_notes if n["kind"] == "issue"), None)
        result.append({
            **issue, "sessions": sessions,
            "found_in": first_handover["session_id"] if first_handover else (found[0] if found else None),
            "handover": handover_issue,
            "resume": _resume_of(issue_events) if handover_issue else None,
            "trace": issue_trace.build_trace(issue["status"], issue_events, facts) if handover_issue else None,
            "events": [
                {"id": e["id"], "kind": e["kind"], "at": e["created_at"], "session_id": e["session_id"]}
                for e in issue_events if not handover_issue and e["kind"] in (issue_trace.RESOLVED, issue_trace.REOPENED)
            ],
            "evidence": items, "evidence_count": len(items),
            "notes": issue_notes, "added_by_user": origin is not None,
            "next_action": origin["next_action"] if origin else "",
        })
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


def get_issue(issue_id: int) -> dict[str, Any]:
    return _with_links([_require_issue(issue_id)])[0]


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


def _status_of(issue: dict[str, Any], events: list[dict[str, Any]]) -> str:
    return issue_trace.status_after(events, issue_trace.base_status(issue["issue_url"]))


def update_issue(
    issue_id: int, status: Optional[str] = None, issue_url: Optional[str] = None, repo: Optional[str] = None
) -> dict[str, Any]:
    issue = _require_issue(issue_id)
    if status is not None:
        _require_in(status, store.ISSUE_STATUSES, "status")
    if status == "closed" and issue["status"] != "closed":
        # Mark resolved is an event, so the trace shows it and Reopen can restore the earlier status.
        store.update_issue(issue_id, _stamp(), None, issue_url, repo)
        store.add_event(issue_id, issue_trace.RESOLVED, "you", None, "", "", _stamp(), _status_of)
    else:
        store.update_issue(issue_id, _stamp(), status, issue_url, repo)
    return _with_links([store.get_issue(issue_id)])[0]


def reopen_issue(issue_id: int) -> dict[str, Any]:
    """Put a resolved issue back to the status it had before it was resolved."""
    issue = _require_issue(issue_id)
    if issue["status"] != "closed":
        raise Conflict("Only a resolved issue can be reopened")
    store.add_event(issue_id, issue_trace.REOPENED, "you", None, "", "", _stamp(), _status_of)
    return _with_links([store.get_issue(issue_id)])[0]
