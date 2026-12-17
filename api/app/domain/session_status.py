"""The one set of session statuses, computed from Claude Code's registry word and what the Ledger knows.

Claude Code writes a free-form `status` (`busy`, `idle`, `shell`, `waiting`) and, while it waits,
`waitingFor`. Clients never read those; they read the typed status computed here.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from enum import Enum
from typing import Optional


class SessionStatus(str, Enum):
    WORKING = "working"
    WORKING_IN_BACKGROUND = "working-in-background"
    NEEDS_YOU = "needs-you"
    YOUR_TURN = "your-turn"
    HANDED_OVER = "handed-over"
    ENDED = "ended"
    UNKNOWN = "unknown"


_LABELS = {
    SessionStatus.WORKING: "Working",
    SessionStatus.WORKING_IN_BACKGROUND: "Working in background",
    SessionStatus.NEEDS_YOU: "Needs you",
    SessionStatus.YOUR_TURN: "Your turn",
    SessionStatus.HANDED_OVER: "Handed over",
    SessionStatus.ENDED: "Ended",
}

_WAITING_LABELS = {"permission prompt": "Needs permission", "input needed": "Has a question"}

# Statuses a session can be Quiet in: something is supposedly running.
QUIET_STATUSES = frozenset({SessionStatus.WORKING, SessionStatus.WORKING_IN_BACKGROUND})

_REGISTRY = {
    "busy": SessionStatus.WORKING,
    "shell": SessionStatus.WORKING_IN_BACKGROUND,
    "waiting": SessionStatus.NEEDS_YOU,
    "idle": SessionStatus.YOUR_TURN,
}


@dataclass(frozen=True)
class StatusInfo:
    status: SessionStatus
    label: str
    raw: str
    waiting_for: str


def waiting_label(waiting_for: str) -> str:
    """The text for a waiting session: the known reasons by name, any other text as is."""
    text = waiting_for.strip()
    return _WAITING_LABELS.get(text.lower(), text or _LABELS[SessionStatus.NEEDS_YOU])


def _instant(value: object) -> Optional[datetime]:
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def handover_is_current(handover_at: object, session_updated_at: object) -> bool:
    """Whether a handover still describes the session: nothing happened in it after the handover was written.

    A session that took a new prompt since has moved on, so its old handover no longer makes it Handed over;
    a new one is written after the next quiet spell. A time that cannot be read counts as current.
    """
    written, updated = _instant(handover_at), _instant(session_updated_at)
    return written is None or updated is None or written >= updated


def status_from_registry(
    raw: Optional[str],
    waiting_for: str = "",
    pending_prompt: bool = False,
    handed_over: bool = False,
) -> StatusInfo:
    """The typed status for a registry word. `raw` None means the file is missing or unreadable (Ended).

    Precedence: needs-you (a Ledger prompt or `waiting`), working, working-in-background, then
    your-turn, which becomes handed-over when a handover was recorded.
    """
    if raw is None:
        return StatusInfo(SessionStatus.ENDED, _LABELS[SessionStatus.ENDED], "", "")
    mapped = _REGISTRY.get(raw, SessionStatus.UNKNOWN)
    if pending_prompt:
        mapped = SessionStatus.NEEDS_YOU
    if mapped is SessionStatus.YOUR_TURN and handed_over:
        mapped = SessionStatus.HANDED_OVER
    if mapped is SessionStatus.UNKNOWN:
        label = raw or "Unknown"
    elif mapped is SessionStatus.NEEDS_YOU and waiting_for.strip():
        label = waiting_label(waiting_for)
    else:
        label = _LABELS[mapped]
    return StatusInfo(mapped, label, raw, waiting_for)
