"""Stops a process and everything it started. Closing a client alone can leave a shell child running."""

from __future__ import annotations

import logging
import subprocess
from typing import Protocol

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
            log.info("terminal op=tree_kill pid=%s result=taskkill_failed code=%s", pid, result.returncode)
