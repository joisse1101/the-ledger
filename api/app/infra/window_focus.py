"""Bringing a window to the front, by running the Ledger's own focus script."""

from __future__ import annotations

import subprocess
from enum import Enum
from pathlib import Path
from app.infra.no_window import NO_WINDOW

FOCUS_SCRIPT = Path(__file__).resolve().parents[3] / "hooks" / "ledgerScripts" / "Focus-VSCodeWindow.ps1"
# Generous: the script lists windows and may restore a minimized one.
FOCUS_TIMEOUT_SECONDS = 15


class FocusResult(Enum):
    FOCUSED = "focused"
    PROCESS_GONE = "process_gone"
    NO_WINDOW = "no_window"


_EXIT_CODES = {0: FocusResult.FOCUSED, 2: FocusResult.PROCESS_GONE}


def focus_window(pid: int, started: str, title_hint: str) -> FocusResult:
    """Run the focus script for process `pid` (which must have started at `started`); any exit code
    other than focused or process gone, a timeout or a missing PowerShell counts as no window."""
    command = [
        "powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(FOCUS_SCRIPT),
        "-ProcessId", str(pid), "-StartTime", started, "-TitleHint", title_hint,
    ]
    try:
        done = subprocess.run(command, check=False, creationflags=NO_WINDOW, timeout=FOCUS_TIMEOUT_SECONDS)
    except (OSError, subprocess.TimeoutExpired):
        return FocusResult.NO_WINDOW
    return _EXIT_CODES.get(done.returncode, FocusResult.NO_WINDOW)
