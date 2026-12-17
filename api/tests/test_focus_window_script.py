"""hooks/ledgerScripts/Focus-VSCodeWindow.ps1, always with -DryRun: no window is ever changed."""

import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest

pytestmark = pytest.mark.skipif(
    sys.platform != "win32" or shutil.which("powershell.exe") is None, reason="a Windows PowerShell script",
)

SCRIPT = Path(__file__).resolve().parents[2] / "hooks" / "ledgerScripts" / "Focus-VSCodeWindow.ps1"
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def _run(pid, start, hint="alpha"):
    command = ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(SCRIPT),
               "-ProcessId", str(pid), "-StartTime", start, "-TitleHint", hint, "-DryRun"]
    done = subprocess.run(command, capture_output=True, timeout=60, check=False, creationflags=NO_WINDOW)
    return done.stdout, done.returncode


def test_a_missing_process_exits_2_quietly():
    assert _run(999999, "2026-01-01T00:00:00.000Z") == (b"", 2)


def test_a_process_with_another_start_time_exits_2():
    child = subprocess.Popen(["powershell.exe", "-NoProfile", "-Command", "Start-Sleep 60"], creationflags=NO_WINDOW)
    try:
        assert _run(child.pid, "2001-01-01T00:00:00.000Z") == (b"", 2)
    finally:
        child.kill()
        child.wait()


def test_a_matching_process_with_no_window_exits_3():
    child = subprocess.Popen(["powershell.exe", "-NoProfile", "-Command", "Start-Sleep 60"], creationflags=NO_WINDOW)
    try:
        started = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        # The script allows a 2 second difference; a start time read back from the process is exact.
        read = subprocess.run(
            ["powershell.exe", "-NoProfile", "-Command",
             f"(Get-Process -Id {child.pid}).StartTime.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')"],
            capture_output=True, timeout=60, check=False, creationflags=NO_WINDOW,
        ).stdout.decode().strip() or started
        assert _run(child.pid, read) == (b"", 3)
    finally:
        child.kill()
        child.wait()
