"""Stops a process and everything it started. Closing a client alone can leave a shell child running."""

from __future__ import annotations

import logging
import subprocess
from typing import Protocol

from app.core.log_context import log_event
from app.infra.no_window import NO_WINDOW

log = logging.getLogger(__name__)


class TreeKiller(Protocol):
    def kill(self, pid: int) -> None: ...


class TaskkillTreeKiller:
    def kill(self, pid: int) -> None:
        result = subprocess.run(
            ["taskkill.exe", "/T", "/F", "/PID", str(pid)],
            capture_output=True,
            check=False,
            creationflags=NO_WINDOW,
        )
        if result.returncode != 0:  # a child that refuses to stop: say so, the caller carries on
            log_event(
                log, logging.WARNING, "terminal.tree_kill_failed", "taskkill could not stop the process tree",
                pid=pid, exit_code=result.returncode,
            )
