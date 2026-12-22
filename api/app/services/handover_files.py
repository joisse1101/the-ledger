"""Where a handover's file lives and the prompt that points a new session at it.

Shared by the handover writer and the log reads, so neither imports the other. Nothing here calls Claude.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Optional

from app.repositories.db import paths

MEMORY_INDEX = "MEMORY.md"
NO_FILE_REASON = "No handover file was saved"


def memory_dir(cwd: str) -> Path:
    """Claude Code's project memory folder for sessions that run in `cwd`."""
    return paths.projects_dir() / paths.sanitize_project_path(cwd) / "memory"


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40] or "session"


def file_name(title: str, session_id: str, earlier: int) -> str:
    """The handover's file name. The first handover of a session keeps the plain name; each later one is
    numbered (`-2`, `-3`) so it never overwrites an earlier one."""
    suffix = "" if earlier <= 0 else f"-{earlier + 1}"
    return f"handover-{slug(title)}-{session_id[:8]}{suffix}.md"


def display_path(cwd: str, pointer: str) -> str:
    """The handover file's path with the home folder written as `~`, so a pasted prompt names no user."""
    path = memory_dir(cwd) / pointer
    try:
        return "~/" + path.relative_to(Path.home()).as_posix()
    except ValueError:
        return path.as_posix()


def resume_prompt(cwd: str, handover: dict) -> tuple[Optional[str], str]:
    """`(text, reason)`: the three-line prompt that resumes from `handover`, or `(None, reason)` when the
    handover has no saved file. It names the issue when the handover has one and never carries the handover text."""
    pointer = handover.get("pointer") or ""
    if not pointer:
        return None, NO_FILE_REASON
    lines = [
        "Resume the work from the handover in my project memory:",
        display_path(cwd, pointer),
    ]
    title = handover.get("issue_title")
    if handover.get("issue_id") and title:
        lines.append(f"Issue: {title} (Ledger issue #{handover['issue_id']}). Read the handover, then continue where it stops.")
    else:
        lines.append("Read the handover, then continue where it stops.")
    return "\n".join(lines), ""
