"""The one set of session statuses, computed from Claude Code's registry word and what the Ledger knows.

Claude Code writes a free-form `status` (`busy`, `idle`, `shell`, `waiting`) and, while it waits,
`waitingFor`. Clients never read those; they read the typed status computed here. A word outside the
known set gives no status (`None`), never an invented one.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum
from typing import Optional, Union


class SessionStatus(str, Enum):
    WORKING = "working"
    WORKING_IN_BACKGROUND = "working-in-background"
    NEEDS_YOU = "needs-you"
    YOUR_TURN = "your-turn"
    HANDED_OVER = "handed-over"
    ENDED = "ended"


_LABELS = {
    SessionStatus.WORKING: "Working",
    SessionStatus.WORKING_IN_BACKGROUND: "Working in background",
    SessionStatus.NEEDS_YOU: "Needs you",
    SessionStatus.YOUR_TURN: "Your turn",
    SessionStatus.HANDED_OVER: "Handed over",
    SessionStatus.ENDED: "Ended",
}

NEEDS_DECISION_LABEL = "Needs decision"
ASKING_LABEL = "Asking a question"
_PERMISSION_PROMPT = "permission prompt"
_INPUT_NEEDED = "input needed"

# Statuses a session can be Quiet in: something is supposedly running.
QUIET_STATUSES = frozenset({SessionStatus.WORKING, SessionStatus.WORKING_IN_BACKGROUND})

# The Ongoing group: the four active statuses. Handed over and Ended are groups of their own.
ONGOING = frozenset({
    SessionStatus.WORKING, SessionStatus.WORKING_IN_BACKGROUND, SessionStatus.NEEDS_YOU, SessionStatus.YOUR_TURN,
})

# A running turn or a waiting question keeps a handover from showing.
_ACTIVE = frozenset({SessionStatus.WORKING, SessionStatus.WORKING_IN_BACKGROUND, SessionStatus.NEEDS_YOU})

_REGISTRY = {
    "busy": SessionStatus.WORKING,
    "shell": SessionStatus.WORKING_IN_BACKGROUND,
    "waiting": SessionStatus.NEEDS_YOU,
    "idle": SessionStatus.YOUR_TURN,
}

TURN_RUNNING_REASON = "A turn is running. Wait until it ends."
QUESTION_WAITING_REASON = "Answer the question first."
STATUS_UNREADABLE_REASON = "Status could not be read."

_BLOCK_REASONS = {
    SessionStatus.WORKING.value: TURN_RUNNING_REASON,
    SessionStatus.WORKING_IN_BACKGROUND.value: TURN_RUNNING_REASON,
    SessionStatus.NEEDS_YOU.value: QUESTION_WAITING_REASON,
}


@dataclass(frozen=True)
class StatusInfo:
    status: Optional[SessionStatus]
    label: str
    raw: str
    waiting_for: str


def status_label(status: SessionStatus) -> str:
    return _LABELS[status]


def waiting_label(waiting_for: str, tool_name: str = "") -> str:
    """The text for a waiting session: "Needs decision: <tool>" (or without the tool) for a permission
    prompt, "Asking a question" for a question, any other text as is."""
    text = waiting_for.strip()
    reason = text.lower()
    if reason == _PERMISSION_PROMPT:
        tool = tool_name.strip()
        return f"{NEEDS_DECISION_LABEL}: {tool}" if tool else NEEDS_DECISION_LABEL
    if reason == _INPUT_NEEDED:
        return ASKING_LABEL
    return text or _LABELS[SessionStatus.NEEDS_YOU]


def resolve_status(
    running_status: Optional[SessionStatus], running: bool, handover_open: bool
) -> Optional[SessionStatus]:
    """The one status every surface shows.

    `running_status` is the status read from the registry (with a pending prompt folded in) and means
    nothing when `running` is False. `handover_open` is "the session's handover follow-up is
    Waiting or missing". Precedence:
    needs-you, working, working-in-background, then an open handover over your-turn and ended. A running
    session whose status cannot be read has none.
    """
    if running and running_status is None:
        return None
    if running and running_status in _ACTIVE:
        return running_status
    if handover_open:
        return SessionStatus.HANDED_OVER
    return SessionStatus.YOUR_TURN if running else SessionStatus.ENDED


def claude_call_block_reason(status: Union[SessionStatus, str, None]) -> Optional[str]:
    """Why a Claude call (Summarise, Write handover) is refused for a session, or None when it may run."""
    if status is None:
        return STATUS_UNREADABLE_REASON
    key = status.value if isinstance(status, SessionStatus) else status
    return _BLOCK_REASONS.get(key)


def status_from_registry(
    raw: Optional[str],
    waiting_for: str = "",
    pending_prompt: bool = False,
    handed_over: bool = False,
    tool_name: str = "",
) -> StatusInfo:
    """The typed status for a registry word. `raw` None means the file is missing or unreadable (Ended).

    A Ledger prompt makes the session needs-you whatever the word; a word outside the known set gives
    no status. `handed_over` is `resolve_status`'s open-handover input.
    """
    if raw is None:
        status = resolve_status(None, False, handed_over)
        return StatusInfo(status, _LABELS[status], "", "")
    mapped = SessionStatus.NEEDS_YOU if pending_prompt else _REGISTRY.get(raw)
    status = resolve_status(mapped, True, handed_over)
    if status is None:
        label = raw
    elif status is SessionStatus.NEEDS_YOU and waiting_for.strip():
        label = waiting_label(waiting_for, tool_name)
    else:
        label = _LABELS[status]
    return StatusInfo(status, label, raw, waiting_for)
