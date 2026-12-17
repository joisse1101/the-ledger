"""window_focus.focus_window maps the script's exit code; the subprocess is mocked, no window is touched."""

import subprocess

import pytest

from app.infra import window_focus
from app.infra.no_window import NO_WINDOW


def _run_returning(monkeypatch, code, calls):
    def fake_run(command, **kwargs):
        calls.append((command, kwargs))
        return subprocess.CompletedProcess(command, code)
    monkeypatch.setattr(subprocess, "run", fake_run)


@pytest.mark.parametrize("code,expected", [(0, "focused"), (2, "process_gone"), (3, "no_window"), (1, "no_window")])
def test_exit_codes_map_to_results(monkeypatch, code, expected):
    calls = []
    _run_returning(monkeypatch, code, calls)

    assert window_focus.focus_window(20, "2026-01-01T09:00:00.000Z", "alpha").value == expected
    (command, kwargs), = calls
    assert command[command.index("-ProcessId") + 1] == "20" and command[-1] == "alpha"
    assert kwargs["creationflags"] == NO_WINDOW


def test_a_timeout_or_missing_powershell_is_no_window(monkeypatch):
    def boom(command, **kwargs):
        raise subprocess.TimeoutExpired(command, 1)
    monkeypatch.setattr(subprocess, "run", boom)

    assert window_focus.focus_window(1, "x", "y") is window_focus.FocusResult.NO_WINDOW
