"""Remote mode's settings: what a stored or submitted value must look like."""

from __future__ import annotations

DEFAULT_REMOTE_HOURS = 8
MIN_REMOTE_HOURS = 1
MAX_REMOTE_HOURS = 24


def validate_remote_hours(raw: object) -> int:
    """`raw` as the hours Remote mode stays on once it is ready; ValueError says why not."""
    # A bool is an int in Python, but `true` is not a number of hours.
    if isinstance(raw, bool) or not isinstance(raw, int):
        raise ValueError("Enter a whole number.")
    if not MIN_REMOTE_HOURS <= raw <= MAX_REMOTE_HOURS:
        raise ValueError(f"Must be a whole number from {MIN_REMOTE_HOURS} to {MAX_REMOTE_HOURS}.")
    return raw
