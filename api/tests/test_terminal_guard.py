"""The guard hook, run as Claude Code runs it: a `python -I` subprocess with hook JSON on stdin."""

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from app.infra.no_window import NO_WINDOW

GUARD = Path(__file__).resolve().parents[1] / "app" / "terminal_guard.py"


@pytest.fixture
def project(tmp_path):
    """A project folder with a sibling worktree inside it and an unrelated folder beside it."""
    root = tmp_path / "app"
    (root / "trees" / "fix").mkdir(parents=True)
    (tmp_path / "other").mkdir()
    return root


def _run(stdin: str, root=None):
    env = {k: v for k, v in os.environ.items() if k != "LEDGER_TERMINAL_ROOT"}
    if root is not None:
        env["LEDGER_TERMINAL_ROOT"] = str(root)
    done = subprocess.run(
        [sys.executable, "-I", str(GUARD)],
        input=stdin, capture_output=True, text=True, env=env, check=False, creationflags=NO_WINDOW,
    )
    return done.returncode, done.stdout


def _call(tool_name, tool_input, cwd):
    return json.dumps({"tool_name": tool_name, "tool_input": tool_input, "cwd": str(cwd)})


def _decision(stdout: str) -> dict:
    return json.loads(stdout)["hookSpecificOutput"]


def test_reading_outside_the_root_is_denied_with_a_reason_naming_the_root(project):
    code, out = _run(_call("Read", {"file_path": str(project.parent / "other" / "a.txt")}, project), project)
    assert code == 0
    decision = _decision(out)
    assert decision["hookEventName"] == "PreToolUse"
    assert decision["permissionDecision"] == "deny"
    assert str(project) in decision["permissionDecisionReason"]


def test_a_relative_path_is_resolved_against_the_cwd(project):
    _, out = _run(_call("Read", {"file_path": "..\\other\\a.txt"}, project), project)
    assert _decision(out)["permissionDecision"] == "deny"


def test_cd_up_in_bash_is_denied(project):
    code, out = _run(_call("Bash", {"command": "cd ../.. && ls"}, project), project)
    assert code == 0
    assert _decision(out)["permissionDecision"] == "deny"


def test_a_quoted_absolute_path_in_a_shell_command_is_checked(project):
    outside = project.parent / "other"
    _, out = _run(_call("PowerShell", {"command": f'Get-ChildItem "{outside}"'}, project), project)
    assert _decision(out)["permissionDecision"] == "deny"


def test_an_edit_in_a_sibling_worktree_is_allowed(project):
    target = project / "trees" / "fix" / "a.py"
    code, out = _run(_call("Edit", {"file_path": str(target)}, project / "trees" / "fix"), project)
    assert (code, out) == (0, "")


def test_a_path_differing_only_in_case_is_inside(project):
    code, out = _run(_call("Read", {"file_path": str(project).upper() + "\\a.txt"}, project), project)
    assert (code, out) == (0, "")


def test_a_plain_shell_command_is_allowed(project):
    code, out = _run(_call("Bash", {"command": "git status && npm test"}, project), project)
    assert (code, out) == (0, "")


def test_cd_to_a_subfolder_is_allowed(project):
    code, out = _run(_call("Bash", {"command": "cd trees/../trees/fix"}, project), project)
    assert (code, out) == (0, "")


@pytest.mark.parametrize("stdin", ["", "not json", "[1, 2]", '{"tool_name": 5}'])
def test_unreadable_input_is_allowed(project, stdin):
    assert _run(stdin, project) == (0, "")


def test_no_root_in_the_environment_allows_everything(project):
    assert _run(_call("Read", {"file_path": "C:\\Windows\\win.ini"}, project)) == (0, "")


def test_an_unbalanced_quote_falls_back_to_plain_splitting(project):
    _, out = _run(_call("Bash", {"command": 'echo "oops ../..'}, project), project)
    assert _decision(out)["permissionDecision"] == "deny"


@pytest.mark.parametrize("command", ["cmd /c dir /b", "taskkill /T /F /PID 4", "findstr /? x", "ls > /dev/null", "dir > NUL"])
def test_windows_switches_and_discard_targets_are_not_paths(project, command):
    assert _run(_call("Bash", {"command": command}, project), project) == (0, "")


def test_a_git_bash_drive_path_inside_the_root_is_allowed(project):
    drive, rest = str(project).split(":", 1)
    msys = "/" + drive.lower() + rest.replace("\\", "/")
    assert _run(_call("Bash", {"command": f"ls {msys}/trees"}, project), project) == (0, "")


def test_a_git_bash_drive_path_outside_the_root_is_denied(project):
    _, out = _run(_call("Bash", {"command": "cat /c/Windows/win.ini"}, project), project)
    assert _decision(out)["permissionDecision"] == "deny"
