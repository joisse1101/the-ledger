"""The terminals' settings: what a stored or submitted session limit must look like."""

from __future__ import annotations

from app.core.terminal_host import MAX_RUNNING_SESSIONS

DEFAULT_TERMINAL_MAX_SESSIONS = MAX_RUNNING_SESSIONS
MIN_TERMINAL_MAX_SESSIONS = 1
MAX_TERMINAL_MAX_SESSIONS = 10


def validate_terminal_max_sessions(raw: object) -> int:
    """`raw` as how many portal sessions may run at once; ValueError says why not."""
    # A bool is an int in Python, but `true` is not a number of sessions.
    if isinstance(raw, bool) or not isinstance(raw, int):
        raise ValueError("Enter a whole number.")
    if not MIN_TERMINAL_MAX_SESSIONS <= raw <= MAX_TERMINAL_MAX_SESSIONS:
        raise ValueError(
            f"Must be a whole number from {MIN_TERMINAL_MAX_SESSIONS} to {MAX_TERMINAL_MAX_SESSIONS}."
        )
    return raw
