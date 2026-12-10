"""Creates a git worktree by running `git`. The command is an argument list with a timeout, never a
shell string. Every call goes through the injected `run`, so tests can use a fake or a throwaway repo.
A failure is raised as `GitWorktreeError` carrying git's own message, so the caller can show it."""

from __future__ import annotations

import logging
import subprocess
from typing import Callable

from app.core.log_context import log_event
from app.infra.no_window import NO_WINDOW

logger = logging.getLogger(__name__)

GIT_TIMEOUT_SECONDS = 30
# `git rev-parse --verify --quiet` exits with this when the ref does not exist.
REF_MISSING_EXIT = 1


class GitWorktreeError(Exception):
    """git could not be run or refused; the message is git's, or says why git did not run."""


class GitWorktrees:
    def __init__(self, run: Callable[..., subprocess.CompletedProcess] = subprocess.run) -> None:
        self._run = run

    def branch_exists(self, root: str, branch: str) -> bool:
        """Whether the local branch `branch` exists in the repo at `root`."""
        command = ["git", "-C", root, "rev-parse", "--verify", "--quiet", f"refs/heads/{branch}"]
        result = self._execute(command)
        if result.returncode == 0:
            return True
        if result.returncode == REF_MISSING_EXIT:
            return False
        raise GitWorktreeError(_message(result))

    def add(self, root: str, path: str, branch: str) -> None:
        """Run `git -C <root> worktree add <path> -b <branch>`; raises `GitWorktreeError` with git's message."""
        result = self._execute(["git", "-C", root, "worktree", "add", path, "-b", branch])
        if result.returncode != 0:
            # The one place a full path is logged: the failure cannot be diagnosed without it. Never git's text.
            log_event(
                logger, logging.WARNING, "git_worktree.add_failed", "git could not add a worktree",
                code=result.returncode, path=path,
            )
            raise GitWorktreeError(_message(result))

    def _execute(self, command: list[str]) -> subprocess.CompletedProcess:
        try:
            return self._run(
                command, capture_output=True, text=True, timeout=GIT_TIMEOUT_SECONDS, creationflags=NO_WINDOW
            )
        except subprocess.TimeoutExpired as err:
            raise GitWorktreeError(f"git did not finish within {GIT_TIMEOUT_SECONDS} seconds") from err
        except OSError as err:
            raise GitWorktreeError(f"could not run git: {err}") from err


def _message(result: subprocess.CompletedProcess) -> str:
    text = (result.stderr or "").strip() or (result.stdout or "").strip()
    return text or f"git exited with code {result.returncode}"
