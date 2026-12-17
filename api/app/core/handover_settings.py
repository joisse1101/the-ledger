"""The handover setting: how long a session waits in Your turn before the Ledger writes its handover."""

from __future__ import annotations

DEFAULT_HANDOVER_MINUTES = 20
MIN_HANDOVER_MINUTES = 5
MAX_HANDOVER_MINUTES = 240


def validate_handover_minutes(raw: object) -> int:
    """`raw` as the minutes of Your turn before a handover is written; ValueError says why not."""
    # A bool is an int in Python, but `true` is not a number of minutes.
    if isinstance(raw, bool) or not isinstance(raw, int):
        raise ValueError("Enter a whole number.")
    if not MIN_HANDOVER_MINUTES <= raw <= MAX_HANDOVER_MINUTES:
        raise ValueError(f"Must be a whole number from {MIN_HANDOVER_MINUTES} to {MAX_HANDOVER_MINUTES}.")
    return raw
