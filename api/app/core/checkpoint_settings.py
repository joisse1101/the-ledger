"""The checkpoint setting: how often the Ledger writes checkpoints."""

from __future__ import annotations

DEFAULT_CHECKPOINT_HOURS = 1
CHECKPOINT_HOUR_CHOICES = (1, 2)


def validate_checkpoint_hours(raw: object) -> int:
    """`raw` as the hours between checkpoints (1 or 2); ValueError says why not."""
    # A bool is an int in Python, but `true` is not a number of hours.
    if isinstance(raw, bool) or not isinstance(raw, int):
        raise ValueError("Enter 1 or 2.")
    if raw not in CHECKPOINT_HOUR_CHOICES:
        raise ValueError("Must be 1 or 2 hours.")
    return raw
