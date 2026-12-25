"""The session log: the Timeline read, and the writes later changes call (checkpoints and handovers)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional, Sequence

from app import deps
from app.domain import follow_up_trace, timeline
from app.repositories import claude_transcripts, session_log_store as store
from app.services import claude_run_service, handover_files, session_links
from app.services.errors import InvalidInput, NotFound

# What a handover with no follow-up says where its follow-up would be; the card offers a retry then.
FOLLOW_UP_MISSING = "The follow-up could not be created."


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
    failures = store.handover_failures(ids)
    ok_times = store.latest_ok_checkpoint_times(ids)
    links = session_links.session_links(ids)
    cards = [
        timeline.build_card(
            t, live.get(t.session_id), handovers.get(t.session_id),
            (checkpoints.get(t.session_id) or {}).get("latest"),
            (checkpoints.get(t.session_id) or {}).get("count", 0),
            flags.get(t.session_id, 0),
            failures.get(t.session_id),
            ok_times.get(t.session_id),
            handover_view(handovers[t.session_id], t.cwd, t.folder or t.cwd) if t.session_id in handovers else None,
            links[t.session_id],
            (checkpoints.get(t.session_id) or {}).get("latest_ok"),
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
    session_id: str, text: str, pointer: str = "", message_count: Optional[int] = None, source: str = "ledger"
) -> dict[str, Any]:
    _require_session(session_id)
    if not text.strip():
        raise InvalidInput("A handover needs text")
    return store.add_handover(session_id, _stamp(), pointer, text.strip(), message_count, source)


def _follow_up_of(handover: dict[str, Any]) -> Optional[dict[str, Any]]:
    if not handover.get("follow_up_id"):
        return None
    return {"id": handover["follow_up_id"], "title": handover["follow_up_title"], "status": handover["follow_up_status"]}


def handover_view(handover: dict[str, Any], cwd: str, folder: str) -> dict[str, Any]:
    """What a card shows of a handover: when it was written, its file, its follow-up (or why there is none, so
    the card can offer a retry), and its resume prompt or the reason there is none. A Done follow-up offers no
    prompt."""
    prompt, reason = handover_files.resume_prompt(cwd, handover, folder)
    done = handover.get("follow_up_status") == follow_up_trace.DONE_STATUS
    follow_up = _follow_up_of(handover)
    return {
        "created_at": handover["created_at"], "pointer": handover["pointer"],
        "follow_up": follow_up, "follow_up_error": "" if follow_up else FOLLOW_UP_MISSING,
        "resume_prompt": None if done else prompt,
        "resume_prompt_reason": "" if done else reason,
    }


def cwd_of(session_id: str) -> str:
    transcript = next(iter(claude_transcripts.load_transcripts([session_id])), None)
    return (transcript.cwd if transcript is not None else "") or deps.live.cwd_for(session_id) or ""


def start_folder_of(session_id: str) -> str:
    """The folder a session was started in, else the one it last worked in; "" when neither is known."""
    transcript = next(iter(claude_transcripts.load_transcripts([session_id])), None)
    return (transcript.folder if transcript is not None else "") or cwd_of(session_id)


def folders_of(session_ids: list[str]) -> dict[str, tuple[str, str]]:
    """`(cwd_of, start_folder_of)` per session id, from one read of the transcripts."""
    if not session_ids:
        return {}
    transcripts = {t.session_id: t for t in claude_transcripts.load_transcripts(session_ids)}
    folders = {}
    for session_id in session_ids:
        transcript = transcripts.get(session_id)
        cwd = (transcript.cwd if transcript is not None else "") or deps.live.cwd_for(session_id) or ""
        folders[session_id] = (cwd, (transcript.folder if transcript is not None else "") or cwd)
    return folders


def handover_summary(session_id: str) -> dict[str, Any]:
    """A session's latest handover as a card shows it (None without one) and its `follow_up` links: what the
    session card needs for Copy resume prompt and its follow-up lines. It also holds the session's typed status
    and flag count (the card's header)."""
    handover = store.latest_handover(session_id)
    live = next((item for item in deps.live.get() if item["session_id"] == session_id), None)
    status, label, quiet = timeline.session_status(live, handover)
    return {
        "handover": (
            handover_view(handover, cwd_of(session_id), start_folder_of(session_id)) if handover else None
        ),
        "follow_up": session_links.session_links([session_id])[session_id],
        "status": status, "status_label": label, "quiet_minutes": quiet,
        "flag_count": store.open_flag_counts([session_id]).get(session_id, 0),
    }


def get_handover(session_id: str, pointer: str = "") -> dict[str, Any]:
    """The latest handover, or (with `pointer`) the one saved under that file name."""
    _require_session(session_id)
    handover = store.handover_by_pointer(session_id, pointer) if pointer else store.latest_handover(session_id)
    if handover is None:
        raise NotFound(f"Session {session_id} has no handover")
    return {**handover, **handover_view(handover, cwd_of(session_id), start_folder_of(session_id))}
