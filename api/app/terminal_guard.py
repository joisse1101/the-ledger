"""PreToolUse guard for portal terminal sessions: refuses tool calls that reach outside the project.

Claude Code runs this as `python -I terminal_guard.py` before each matching tool call and sends the call
as JSON on stdin. The allowed root comes from `LEDGER_TERMINAL_ROOT`. It catches mistakes, not a
determined escape (a script file can still open other folders), and imports nothing from `app` so it
starts fast. A deny prints a hook decision on stdout; an allow prints nothing. Both exit 0.
"""

from __future__ import annotations

import json
import ntpath
import os
import re
import shlex
import sys
from typing import Optional

ROOT_ENV = "LEDGER_TERMINAL_ROOT"
FILE_PATH_KEYS = ("file_path", "notebook_path", "path")
SHELL_TOOLS = {"Bash", "PowerShell"}
_DRIVE_LETTER = re.compile(r"^[A-Za-z]:")
# A Windows switch such as `/c`, `/T`, `/?` or `/PID`, not a path. Unix-style paths such as `/tmp`
# are lowercase, so only one or two letters, or an all-uppercase word, count as a switch.
_SWITCH = re.compile(r"^/([A-Za-z?]{1,2}|[A-Z]+)(:.*)?$")
# A Git Bash drive path such as `/c/Users/...`, which means `C:\Users\...`.
_MSYS_DRIVE = re.compile(r"^/([A-Za-z])(?=/|$)")
# Places that discard output; writing there reaches no folder.
_DISCARD = {"/dev/null", "nul", "$null"}
_QUOTES = "\"'"


def _key(path: str) -> str:
    return ntpath.normcase(ntpath.normpath(path))


def _resolve(raw: str, cwd: str) -> str:
    raw = _MSYS_DRIVE.sub(lambda m: m.group(1) + ":", raw)
    return _key(ntpath.join(cwd, os.path.expanduser(raw)))


def _is_inside(path: str, root_key: str) -> bool:
    return path == root_key or path.startswith(root_key.rstrip("\\") + "\\")


def _looks_like_path(word: str) -> bool:
    if word.lower() in _DISCARD or _SWITCH.match(word):
        return False
    return bool(_DRIVE_LETTER.match(word)) or word.startswith(("\\\\", "~", "/")) or ".." in word


def _words(command: str) -> list[str]:
    try:
        words = shlex.split(command, posix=False)
    except ValueError:
        words = command.split()
    return [word.strip(_QUOTES) for word in words]


def _paths_in(tool_name: str, tool_input: dict) -> list[str]:
    if tool_name in SHELL_TOOLS:
        command = tool_input.get("command")
        return [w for w in _words(command) if _looks_like_path(w)] if isinstance(command, str) else []
    return [v for k in FILE_PATH_KEYS if isinstance(v := tool_input.get(k), str) and v]


def find_outside(payload: dict, root: str) -> Optional[str]:
    """The first path in the call that lies outside `root`, or None when the call is fine."""
    tool_input = payload.get("tool_input")
    tool_name = payload.get("tool_name")
    if not isinstance(tool_input, dict) or not isinstance(tool_name, str):
        return None
    cwd = payload.get("cwd") if isinstance(payload.get("cwd"), str) and payload.get("cwd") else root
    root_key = _key(root)
    for raw in _paths_in(tool_name, tool_input):
        if not _is_inside(_resolve(raw, cwd), root_key):
            return raw
    return None


def _deny(raw: str, root: str) -> dict:
    reason = f"Blocked: '{raw}' is outside this session's project folder, {root}. Work inside that folder only."
    return {
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": reason,
        }
    }


def main() -> int:
    root = os.environ.get(ROOT_ENV)
    if not root:
        return 0
    try:
        payload = json.loads(sys.stdin.read())
    except (ValueError, OSError):
        return 0  # unreadable input is allowed; Claude Code's own prompts still apply
    if not isinstance(payload, dict):
        return 0
    outside = find_outside(payload, root)
    if outside is not None:
        print(json.dumps(_deny(outside, root)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
