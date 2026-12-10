"""Counts a folder's uncommitted changes by running `git diff HEAD --shortstat`. The command is an
argument list with a short timeout, never a shell string. Any failure gives `None`, never an error."""

from __future__ import annotations

import logging
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

from app.core.log_context import log_event
from app.infra.no_window import NO_WINDOW

logger = logging.getLogger(__name__)

GIT_DIFF_TIMEOUT_SECONDS = 5

_FILES = re.compile(r"(\d+) files? changed")
_ADDED = re.compile(r"(\d+) insertions?\(\+\)")
_REMOVED = re.compile(r"(\d+) deletions?\(-\)")


@dataclass(frozen=True)
class DiffStat:
    """Files changed and lines added and removed by uncommitted changes (staged and unstaged,
    untracked files not counted). A clean tree is all zeros."""

    files: int
    added: int
    removed: int


def diff_stat(
    folder: str, run: Callable[..., subprocess.CompletedProcess] = subprocess.run
) -> Optional[DiffStat]:
    """The uncommitted changes of the git work tree at `folder`, or `None` when it is not a work tree,
    git fails, or git takes longer than `GIT_DIFF_TIMEOUT_SECONDS`."""
    command = ["git", "-C", folder, "diff", "HEAD", "--shortstat"]
    try:
        result = run(command, capture_output=True, text=True, timeout=GIT_DIFF_TIMEOUT_SECONDS, creationflags=NO_WINDOW)
    except subprocess.TimeoutExpired:
        # The folder's last name only: its full path holds the user's folders.
        log_event(
            logger, logging.WARNING, "git_diff.timeout", "git diff took too long",
            name=Path(folder).name, timeout_seconds=GIT_DIFF_TIMEOUT_SECONDS,
        )
        return None
    except OSError as err:
        log_event(
            logger, logging.WARNING, "git_diff.git_failed", "git could not be run",
            name=Path(folder).name, error_type=type(err).__name__,
        )
        return None
    if result.returncode != 0:
        return None
    return _parse(result.stdout or "")


def _parse(shortstat: str) -> DiffStat:
    return DiffStat(files=_count(_FILES, shortstat), added=_count(_ADDED, shortstat), removed=_count(_REMOVED, shortstat))


def _count(pattern: re.Pattern[str], text: str) -> int:
    match = pattern.search(text)
    return int(match.group(1)) if match else 0
