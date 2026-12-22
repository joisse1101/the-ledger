"""Who may see pending prompts, and keeping the pending list current."""

from __future__ import annotations

from typing import Optional

from app import deps
from app.domain.auto_approve_policy import QUESTION_TOOL
from app.domain.session_status import status_from_registry


def sweep() -> None:
    """Drop every pending prompt whose session already moved on (answered in the terminal, say).

    Run ahead of each read/answer of the pending prompts rather than on a timer of its own: a
    prompt only matters while something is polling, and the transcript reads it costs are cached
    by file stat.
    """
    deps.decisions.sweep(deps.live.latest_activity)


def can_see(local: bool) -> bool:
    """The machine's own browser always sees pending prompts; another device only while Remote mode is on."""
    return local or deps.decisions.remote_mode_enabled()


def pending_for(session_id: str, local: bool) -> Optional[dict]:
    sweep()
    return deps.decisions.peek(session_id) if can_see(local) else None


def _with_prompt_status(item: dict, prompt: Optional[dict]) -> dict:
    """The item with a Ledger-held prompt folded into its status: that session needs you, and is not Quiet."""
    if prompt is None:
        return item
    waiting_for = "input needed" if prompt.get("tool_name") == QUESTION_TOOL else "permission prompt"
    info = status_from_registry(
        item["status_raw"], waiting_for, pending_prompt=True, tool_name=prompt.get("tool_name") or ""
    )
    return {**item, "status": info.status.value, "status_label": info.label, "quiet_minutes": None}


def live_with_prompts(local: bool) -> list[dict]:
    sweep()
    visible = can_see(local)
    live = deps.live.get()
    deps.decisions.prune_auto_approve(item["session_id"] for item in live)
    return [
        {
            **_with_prompt_status(item, deps.decisions.peek(item["session_id"])),
            "pending_decision": deps.decisions.peek(item["session_id"]) if visible else None,
            "auto_approve": deps.decisions.auto_approve_enabled(item["session_id"]),
            "last_auto_approved": deps.decisions.last_auto_approved(item["session_id"]),
        }
        for item in live
    ]


def relay_hook_seen() -> bool:
    """Whether any prompt has been relayed since the backend started."""
    return deps.decisions.relay_hook_seen()


async def register(session_id: str, tool_name: str, tool_input: dict) -> dict:
    """Register a prompt and hold until it is answered, cleared or the wait elapses."""
    return await deps.decisions.request_decision(session_id, tool_name, tool_input)


def auto_approve_available() -> bool:
    """Whether the app offers auto-approve: a prompt has registered since the backend started."""
    return deps.decisions.relay_hook_seen()
