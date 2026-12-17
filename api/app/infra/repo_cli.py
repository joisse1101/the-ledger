"""Reads a project folder's git remote and its open issue and pull request counts by running `git`
and the GitHub CLI. Every call goes through the injected `run`, so tests use a fake. A failure
(missing binary, signed-out `gh`, timeout, odd output) is logged and answered with None: the
caller shows `--` rather than failing."""

from __future__ import annotations

import json
import logging
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Optional

from app.core.log_context import log_event
from app.infra.no_window import NO_WINDOW

logger = logging.getLogger(__name__)

GIT_TIMEOUT_SECONDS = 10
GH_TIMEOUT_SECONDS = 20
# `gh` lists 30 items unless told otherwise; a repo past this many open items shows this many.
LIST_LIMIT = 1000


def _attributes(command: list[str], project_path: str) -> dict[str, str]:
    """What every failure event says about the call: the command's first three words and the folder's last name.

    `git -C <folder>` puts the folder inside those three words, so a word equal to the folder is cut to its
    last name segment: the full path of a user's folder never reaches the log.
    """
    words = [Path(word).name if word == project_path else word for word in command[:3]]
    return {"command": " ".join(words), "name": Path(project_path).name}


def _outcome(item: Any) -> Optional[PrOutcome]:
    if not isinstance(item, dict):
        return None
    state = str(item.get("state", "")).lower()
    if state not in _STATE_RANK or not isinstance(item.get("number"), int):
        return None
    return PrOutcome(number=item["number"], state=state, url=str(item.get("url", "")))


@dataclass(frozen=True)
class OpenCounts:
    issues: int
    prs: int


@dataclass(frozen=True)
class PrOutcome:
    number: int
    state: str  # "merged", "open" or "closed"
    url: str


# Pull requests of one branch are few; this many is plenty to find the merged one.
PR_LIST_LIMIT = 10
_STATE_RANK = {"merged": 0, "open": 1, "closed": 2}


class RepoCli:
    def __init__(self, run: Callable[..., subprocess.CompletedProcess] = subprocess.run) -> None:
        self._run = run

    def remote_url(self, project_path: str) -> Optional[str]:
        """The `origin` remote's URL, or None when the folder is not a repo or has no origin."""
        result = self._execute(["git", "-C", project_path, "remote", "get-url", "origin"], project_path, GIT_TIMEOUT_SECONDS)
        if result is None:
            return None
        return result.stdout.strip() or None

    def open_counts(self, project_path: str) -> Optional[OpenCounts]:
        """Open issues and open pull requests of the repo `project_path` is a clone of, or None when
        either count cannot be read (so a half-answer is never shown)."""
        issues = self._open_count("issue", project_path)
        prs = self._open_count("pr", project_path)
        if issues is None or prs is None:
            return None
        return OpenCounts(issues=issues, prs=prs)

    def pr_for_branch(self, project_path: str, branch: str) -> Optional[PrOutcome]:
        """The pull request opened from `branch`: a merged one first, then an open one, then the newest
        closed one. None when there is none or `gh` cannot answer."""
        command = [
            "gh", "pr", "list", "--head", branch, "--state", "all",
            "--json", "number,state,url", "--limit", str(PR_LIST_LIMIT),
        ]
        result = self._execute(command, project_path, GH_TIMEOUT_SECONDS, cwd=Path(project_path))
        if result is None:
            return None
        try:
            items = json.loads(result.stdout)
        except json.JSONDecodeError:
            log_event(
                logger, logging.WARNING, "repo_cli.unreadable_output", "A repo command printed something unreadable",
                **_attributes(command, project_path),
            )
            return None
        outcomes = [_outcome(item) for item in items] if isinstance(items, list) else []
        found = [outcome for outcome in outcomes if outcome is not None]
        # `gh` lists the newest first and `min` keeps the first of equals, so a tie goes to the newest.
        return min(found, key=lambda outcome: _STATE_RANK[outcome.state], default=None)

    def create_issue(self, project_path: str, title: str, body: str) -> Optional[str]:
        """Create an issue in the repo `project_path` is a clone of and return its URL, or None when `gh`
        could not (missing, signed out, timed out, or it printed no link)."""
        command = ["gh", "issue", "create", "--title", title, "--body", body]
        result = self._execute(command, project_path, GH_TIMEOUT_SECONDS, cwd=Path(project_path))
        if result is None:
            return None
        lines = [line.strip() for line in result.stdout.splitlines() if line.strip()]
        url = lines[-1] if lines else ""
        if not url.startswith("https://"):
            log_event(
                logger, logging.WARNING, "repo_cli.unreadable_output", "A repo command printed something unreadable",
                **_attributes(command, project_path),
            )
            return None
        return url

    def _open_count(self, kind: str, project_path: str) -> Optional[int]:
        command = ["gh", kind, "list", "--state", "open", "--json", "number", "--limit", str(LIST_LIMIT)]
        result = self._execute(command, project_path, GH_TIMEOUT_SECONDS, cwd=Path(project_path))
        if result is None:
            return None
        try:
            items = json.loads(result.stdout)
        except json.JSONDecodeError:
            log_event(
                logger, logging.WARNING, "repo_cli.unreadable_output", "A repo command printed something unreadable",
                **_attributes(command, project_path),
            )
            return None
        return len(items) if isinstance(items, list) else None

    def _execute(
        self, command: list[str], project_path: str, timeout: int, cwd: Optional[Path] = None
    ) -> Optional[Any]:
        try:
            result = self._run(
                command,
                cwd=cwd,
                capture_output=True,
                text=True,
                timeout=timeout,
                creationflags=NO_WINDOW,
            )
        except (OSError, subprocess.TimeoutExpired) as err:
            log_event(
                logger, logging.WARNING, "repo_cli.failed", "A repo command could not be run",
                error_type=type(err).__name__, **_attributes(command, project_path),
            )
            return None
        if result.returncode != 0:
            # The command's own error text is left out: it can hold paths and account names.
            log_event(
                logger, logging.WARNING, "repo_cli.nonzero_exit", "A repo command exited with an error",
                code=result.returncode, **_attributes(command, project_path),
            )
            return None
        return result
