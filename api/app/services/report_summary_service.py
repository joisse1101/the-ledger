"""The progress report's "Summarise missing notes": which finished sessions lack a summary, what one
combined run would send, and the batch run itself (at most 10 newest sessions, one after another on one
thread). Only `run_batch`, on the registry's thread, calls Claude."""

from __future__ import annotations

from typing import Any, Optional, Sequence

from app.domain.session_status import SessionStatus
from app.repositories import claude_transcripts, session_log_store as store
from app.services import checkpoint_service, claude_run_service, session_log_service
from app.services.errors import Conflict, EstimateFailed

FINISHED = (SessionStatus.ENDED.value, SessionStatus.HANDED_OVER.value)


def missing_sessions(
    range_name: Optional[str] = None,
    months: Sequence[str] = (),
    projects: Sequence[str] = (),
    flagged_only: bool = False,
    session_ids: Optional[Sequence[str]] = None,
) -> list[dict[str, Any]]:
    """The finished sessions in range with user or assistant text and no ok checkpoint, newest first, as
    `{session_id, title, path, prompt}`. `session_ids` narrows them (Retry failed ones)."""
    cards = session_log_service.get_timeline(range_name, months, projects, "all", flagged_only)["cards"]
    finished = [c for c in cards if c["status"] in FINISHED and (session_ids is None or c["session_id"] in session_ids)]
    finished.sort(key=lambda c: c["updated_at"] or "", reverse=True)
    paths = {t.session_id: t.path for t in claude_transcripts.load_transcripts([c["session_id"] for c in finished])}
    found = []
    for card in finished:
        sid = card["session_id"]
        if sid not in paths or any(row["state"] == "ok" for row in store.list_checkpoints(sid)):
            continue
        try:
            prompt, _, _ = checkpoint_service.build_prompt(sid, paths[sid], strict=True)
        except OSError as err:
            raise EstimateFailed("A transcript could not be read.") from err
        if prompt is not None:
            found.append({"session_id": sid, "title": card["title"] or card["why"][:60] or sid, "path": paths[sid], "prompt": prompt})
    return found


def estimate(
    range_name: Optional[str] = None,
    months: Sequence[str] = (),
    projects: Sequence[str] = (),
    flagged_only: bool = False,
    session_ids: Optional[Sequence[str]] = None,
) -> dict[str, Any]:
    """One combined estimate: the sum of the per-session Haiku estimates of the (at most 10 newest) sessions
    a press would summarise, and a reply cap of 300 tokens each."""
    found = missing_sessions(range_name, months, projects, flagged_only, session_ids)
    chosen = found[: checkpoint_service.MAX_SESSIONS_PER_RUN]
    return {
        "model": checkpoint_service.MODEL,
        "input_tokens": sum(checkpoint_service.tokens_for(item["prompt"]) for item in chosen),
        "reply_cap_tokens": checkpoint_service.REPLY_CAP_TOKENS * len(chosen),
        "sessions": len(chosen),
        "total_missing": len(found),
        "nothing_new": not chosen,
    }


NOTHING_MISSING = "Every finished session already has a summary."
ACTION = "summarise-missing"


def missing_notes(
    range_name: Optional[str] = None,
    months: Sequence[str] = (),
    projects: Sequence[str] = (),
    flagged_only: bool = False,
) -> dict[str, Any]:
    """`{count, session_ids}` of the finished sessions in range without a summary (all of them, not only
    the 10 a press would take). No Claude call."""
    found = missing_sessions(range_name, months, projects, flagged_only)
    return {"count": len(found), "session_ids": [item["session_id"] for item in found]}


def _summarise_batch(chosen: list[dict[str, Any]]) -> dict[str, Any]:
    """Summarise each chosen session in turn. A failure is recorded and never stops the others; the
    sessions that worked stay saved. Progress is `{done, total, failed}` (done counts every session tried).
    Raises Conflict when every session failed, so the run shows as failed with the first reason."""
    failed: list[dict[str, str]] = []
    total = len(chosen)
    for index, item in enumerate(chosen):
        try:
            with checkpoint_service._lock:
                checkpoint = checkpoint_service._summarise(item["session_id"], item["path"])
            reason = checkpoint["error"] if checkpoint and checkpoint["state"] == "failed" else None
        except Exception as err:  # one session never blocks the rest
            reason = str(err) or "The summary could not be written."
        if reason:
            failed.append({"session_id": item["session_id"], "title": item["title"], "reason": reason})
        claude_run_service.set_progress(
            claude_run_service.REPORT_KEY, {"done": index + 1, "total": total, "failed": list(failed)}
        )
    if failed and len(failed) == total:
        raise Conflict(failed[0]["reason"])
    return {"summarised": total - len(failed), "failed": failed}


def start_batch(
    range_name: Optional[str] = None,
    months: Sequence[str] = (),
    projects: Sequence[str] = (),
    flagged_only: bool = False,
    session_ids: Optional[Sequence[str]] = None,
) -> dict[str, Any]:
    """Start the batch on a thread and return its running state. Conflict "Already running." for a batch
    in flight, or "Every finished session already has a summary." when nothing is missing."""
    current = claude_run_service.get(claude_run_service.REPORT_KEY)
    if current is not None and current["state"] == "running":
        raise Conflict(claude_run_service.ALREADY_RUNNING)
    chosen = missing_sessions(range_name, months, projects, flagged_only, session_ids)[
        : checkpoint_service.MAX_SESSIONS_PER_RUN
    ]
    if not chosen:
        raise Conflict(NOTHING_MISSING)
    return claude_run_service.start(
        claude_run_service.REPORT_KEY, ACTION, checkpoint_service.MODEL, lambda: _summarise_batch(chosen),
        progress={"done": 0, "total": len(chosen), "failed": []},
        input_tokens=sum(checkpoint_service.tokens_for(item["prompt"]) for item in chosen),
    )


def batch_state() -> Optional[dict[str, Any]]:
    """The batch run (running, or the last finished one), or None."""
    return claude_run_service.get(claude_run_service.REPORT_KEY)
