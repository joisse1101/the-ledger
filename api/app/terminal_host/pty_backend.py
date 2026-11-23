"""The pseudo-terminal seam: the real ConPTY backend on `pywinpty`, and the process-tree killer.

The session manager only sees `PtyBackend` and `PtyHandle`, so tests swap in a fake terminal.
"""

from __future__ import annotations

import subprocess
from typing import Mapping, Optional, Protocol, Sequence

from app.infra.no_window import NO_WINDOW


class PtyHandle(Protocol):
    """One running terminal process."""

    pid: int
    exitstatus: Optional[int]

    def read(self) -> bytes | str:
        """Block until output arrives. Raises `EOFError` once the terminal is closed."""

    def write(self, data: str) -> None: ...

    def resize(self, cols: int, rows: int) -> None: ...

    def isalive(self) -> bool: ...


class PtyBackend(Protocol):
    def spawn(
        self, argv: Sequence[str], cwd: str, env: Mapping[str, str], cols: int, rows: int
    ) -> PtyHandle: ...


class TreeKiller(Protocol):
    def kill(self, pid: int) -> None: ...


class WinPtyHandle:
    def __init__(self, process) -> None:
        self._process = process

    @property
    def pid(self) -> int:
        return self._process.pid

    @property
    def exitstatus(self) -> Optional[int]:
        return self._process.exitstatus

    def read(self) -> str:
        return self._process.read()

    def write(self, data: str) -> None:
        self._process.write(data)

    def resize(self, cols: int, rows: int) -> None:
        self._process.setwinsize(rows, cols)

    def isalive(self) -> bool:
        return self._process.isalive()


class WinPtyBackend:
    """ConPTY through `winpty.PtyProcess`."""

    def spawn(
        self, argv: Sequence[str], cwd: str, env: Mapping[str, str], cols: int, rows: int
    ) -> WinPtyHandle:
        from winpty import PtyProcess  # imported here so tests and other platforms never need it

        process = PtyProcess.spawn(list(argv), cwd=cwd, env=dict(env), dimensions=(rows, cols))
        return WinPtyHandle(process)


class TaskkillTreeKiller:
    """Ends a process and everything it started. Closing the pty alone can leave children running."""

    def kill(self, pid: int) -> None:
        subprocess.run(
            ["taskkill.exe", "/T", "/F", "/PID", str(pid)],
            capture_output=True,
            check=False,
            creationflags=NO_WINDOW,
        )
