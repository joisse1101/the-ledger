"""The session-status setting: what a stored or submitted Quiet threshold must look like."""

from __future__ import annotations

DEFAULT_QUIET_MINUTES = 30
MIN_QUIET_MINUTES = 1
MAX_QUIET_MINUTES = 240


def validate_quiet_minutes(raw: object) -> int:
    """`raw` as the minutes of transcript silence before a working session shows Quiet; ValueError says why not."""
    # A bool is an int in Python, but `true` is not a number of minutes.
    if isinstance(raw, bool) or not isinstance(raw, int):
        raise ValueError("Enter a whole number.")
    if not MIN_QUIET_MINUTES <= raw <= MAX_QUIET_MINUTES:
        raise ValueError(f"Must be a whole number from {MIN_QUIET_MINUTES} to {MAX_QUIET_MINUTES}.")
    return raw
