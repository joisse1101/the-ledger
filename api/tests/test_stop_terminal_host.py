"""Stop-TerminalHost (scripts/Ledger-Common.ps1), the part of Stop-Ledger.ps1 that ends the session host.

Runs the real function in Windows PowerShell against a mock `.ledger` folder under pytest's base
temp (`.scratch/pytest`). The "host" is a sleeping Python process; nothing of the real api/.ledger is read.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

import pytest

from test_ledger_common import HELPER, _ps

pytestmark = pytest.mark.skipif(
    sys.platform != "win32" or shutil.which("powershell.exe") is None,
    reason="the stop script is a Windows PowerShell script",
)

STOP_SCRIPT = HELPER.parents[1] / "Stop-Ledger.ps1"
HOST_FILE = "terminal-host.json"


def write_host_file(ledger: Path, pid: int) -> Path:
    ledger.mkdir(parents=True, exist_ok=True)
    path = ledger / HOST_FILE
    path.write_text(json.dumps({"port": 1, "secret": "s", "pid": pid}), encoding="utf-8")
    return path


@pytest.fixture
def fake_host():
    process = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(120)"])
    yield process
    process.kill()
    process.wait()


def test_stops_the_host_from_its_pid_and_removes_the_file(tmp_path, fake_host):
    ledger = tmp_path / ".ledger"
    host_file = write_host_file(ledger, fake_host.pid)

    output = _ps(f"Stop-TerminalHost -LedgerDir '{ledger}'")

    deadline = time.monotonic() + 10
    while fake_host.poll() is None and time.monotonic() < deadline:
        time.sleep(0.1)
    assert fake_host.poll() is not None, "the host process is still running"
    assert not host_file.exists()
    assert f"PID {fake_host.pid}" in output


def test_a_dead_pid_is_tolerated_and_the_file_is_removed(tmp_path):
    ledger = tmp_path / ".ledger"
    host_file = write_host_file(ledger, 2_000_000_000)

    output = _ps(f"Stop-TerminalHost -LedgerDir '{ledger}'")

    assert "nothing to stop" in output
    assert not host_file.exists()


def test_a_pid_that_belongs_to_another_program_is_left_running(tmp_path):
    other = subprocess.Popen(["ping.exe", "-n", "30", "127.0.0.1"], stdout=subprocess.DEVNULL)
    try:
        ledger = tmp_path / ".ledger"
        host_file = write_host_file(ledger, other.pid)

        _ps(f"Stop-TerminalHost -LedgerDir '{ledger}'")

        assert other.poll() is None
        assert not host_file.exists()
    finally:
        other.kill()
        other.wait()


def test_no_host_file_is_not_an_error(tmp_path):
    assert _ps(f"Stop-TerminalHost -LedgerDir '{tmp_path / 'absent'}'") == ""


def test_an_unreadable_host_file_warns_and_is_removed(tmp_path):
    ledger = tmp_path / ".ledger"
    ledger.mkdir()
    (ledger / HOST_FILE).write_text("not json", encoding="utf-8")

    result = subprocess.run(
        ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
         f". '{HELPER}'; Stop-TerminalHost -LedgerDir '{ledger}'"],
        capture_output=True, text=True, timeout=60, check=False,
    )

    assert result.returncode == 0, result.stdout + result.stderr
    assert "Could not read" in result.stderr + result.stdout
    assert not (ledger / HOST_FILE).exists()


def test_stop_ledger_script_parses_and_calls_the_helper():
    parse = (
        f"$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('{STOP_SCRIPT}', [ref]$null, [ref]$e); "
        "if ($e.Count) { $e | ForEach-Object { $_.Message }; exit 1 }"
    )
    assert _ps(parse) == ""
    assert "Stop-TerminalHost -LedgerDir" in STOP_SCRIPT.read_text(encoding="utf-8")
