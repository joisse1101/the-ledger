"""Open in terminal: bring the VS Code window a live session runs in to the front."""

from __future__ import annotations

import logging
from pathlib import PurePath

from app import deps
from app.core.log_context import log_event
from app.infra import window_focus
from app.repositories import session_terminals
from app.services.errors import Conflict, NotFound

logger = logging.getLogger(__name__)

_REFUSALS = {
    "no_link": "No terminal was recorded for this session. Install the lineage hook, or resume the session.",
    window_focus.FocusResult.PROCESS_GONE.value: "The terminal's VS Code window is no longer running.",
    window_focus.FocusResult.NO_WINDOW.value: "No VS Code window for this session could be brought to the front.",
}


class NoTerminal(Conflict):
    """The terminal could not be focused; `reason` tells the client why (HTTP 409)."""

    def __init__(self, reason: str) -> None:
        super().__init__(_REFUSALS[reason])
        self.fields = {"state": "no_terminal", "reason": reason}


def _refuse(session_id: str, reason: str) -> NoTerminal:
    log_event(logger, logging.INFO, "session.focus_terminal", "A session's terminal could not be focused", session=session_id, result=reason)
    return NoTerminal(reason)


def focus_terminal(session_id: str) -> None:
    # The folder comes from the registry and the process from the hook's own file, never the request.
    cwd = deps.live.cwd_for(session_id)
    if cwd is None:
        raise NotFound("unknown or not-live session")
    link = session_terminals.read_link(session_id)
    host = session_terminals.window_host(link) if link is not None else None
    if host is None:
        raise _refuse(session_id, "no_link")
    result = window_focus.focus_window(host.pid, host.start, PurePath(cwd.replace("\\", "/")).name)
    if result is not window_focus.FocusResult.FOCUSED:
        raise _refuse(session_id, result.value)
    log_event(logger, logging.INFO, "session.focus_terminal", "A session's terminal window was brought to the front", session=session_id, result="ok")
