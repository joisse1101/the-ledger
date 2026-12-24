"""The in-memory registry of Claude runs: one run per key (a session id, or `REPORT_KEY` for the progress
report's batch), executed on a thread so a request can answer 202 and the page can be closed.

A run is `running`, then `done` or `failed`. The finished entry is kept until the next run for the same key
or a restart. A failure is also saved by the service that ran (a failed checkpoint row, a handover failure
row), so it survives a restart. This module never calls Claude itself; the function it runs does.
"""

from __future__ import annotations

import logging
import threading
from datetime import datetime, timezone
from typing import Any, Callable, Optional

from app.core.log_context import log_event
from app.services.errors import Conflict

logger = logging.getLogger(__name__)

REPORT_KEY = "report-batch"
ALREADY_RUNNING = "Already running."

_lock = threading.Lock()
_runs: dict[str, dict[str, Any]] = {}
_threads: dict[str, threading.Thread] = {}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _public(entry: dict[str, Any]) -> dict[str, Any]:
    out = {k: v for k, v in entry.items() if v is not None}
    if "progress" in out:
        out["progress"] = {**out["progress"], "failed": list(out["progress"].get("failed", []))}
    return out


def get(key: str) -> Optional[dict[str, Any]]:
    """The run for `key` (running, or the last finished one), or None."""
    with _lock:
        entry = _runs.get(key)
        return None if entry is None else _public(entry)


def set_progress(key: str, progress: dict[str, Any]) -> None:
    """Record a running run's progress, `{done, total, failed: [...]}` for the report batch."""
    with _lock:
        if key in _runs:
            _runs[key]["progress"] = progress


def _execute(key: str, fn: Callable[[], Any]) -> None:
    try:
        result, error = fn(), None
    except Exception as err:  # a run never takes the server down; its reason is shown on the card
        log_event(logger, logging.WARNING, "claude_run.failed", "A Claude run failed")
        result, error = None, str(err) or "The run failed."
    with _lock:
        entry = _runs[key]
        entry["state"] = "failed" if error else "done"
        entry["finished_at"] = _now()
        if error:
            entry["error"] = error
        else:
            entry["result"] = result


def start(
    key: str,
    action: str,
    model: str,
    fn: Callable[[], Any],
    progress: Optional[dict[str, Any]] = None,
    input_tokens: Optional[int] = None,
    request: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Run `fn` on a thread for `key` and return the running entry. Conflict "Already running." when `key`
    has a run in flight. `fn`'s return value is kept as the run's `result`; an exception fails the run.
    `input_tokens` is the estimate of what the run sends, kept on the entry for the Done line. `request` is what
    the user asked with, kept on the entry so Try again can ask the same; a restart forgets it."""
    with _lock:
        current = _runs.get(key)
        if current is not None and current["state"] == "running":
            raise Conflict(ALREADY_RUNNING)
        entry: dict[str, Any] = {"action": action, "state": "running", "model": model, "started_at": _now()}
        if progress is not None:
            entry["progress"] = progress
        if input_tokens is not None:
            entry["input_tokens"] = input_tokens
        if request is not None:
            entry["request"] = request
        _runs[key] = entry
        thread = threading.Thread(target=_execute, args=(key, fn), name=f"claude-run-{key}", daemon=True)
        _threads[key] = thread
        snapshot = _public(entry)
    thread.start()
    return snapshot


def wait(key: str, timeout: float = 10.0) -> None:
    """Block until the run for `key` has finished (for tests)."""
    thread = _threads.get(key)
    if thread is not None:
        thread.join(timeout)


def wait_all(timeout: float = 10.0) -> None:
    """Block until every started run has finished (for tests)."""
    for thread in list(_threads.values()):
        thread.join(timeout)


def reset() -> None:
    """Forget every run (for tests)."""
    with _lock:
        _runs.clear()
        _threads.clear()
