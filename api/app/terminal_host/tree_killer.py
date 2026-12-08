"""Stops a process and everything it started. Closing a client alone can leave a shell child running."""

from __future__ import annotations

import subprocess
from typing import Protocol

from app.infra.no_window import NO_WINDOW


class TreeKiller(Protocol):
    def kill(self, pid: int) -> None: ...


class TaskkillTreeKiller:
    def kill(self, pid: int) -> None:
        subprocess.run(
            ["taskkill.exe", "/T", "/F", "/PID", str(pid)],
            capture_output=True,
            check=False,
            creationflags=NO_WINDOW,
        )
