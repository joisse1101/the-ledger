"""Runs the toolkit's read-only init check on a project folder and validates its report. The check
prints one JSON object per command; anything else (missing file, non-zero exit, timeout, odd output,
an unknown status from a newer toolkit) is logged and answered with `unknown`, never a guess. Every
call goes through the injected `run`, so tests use a fake."""

from __future__ import annotations

import json
import logging
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Optional

from app.core.log_context import log_event
from app.infra.no_window import NO_WINDOW

logger = logging.getLogger(__name__)

CHECK_TIMEOUT_SECONDS = 20
# The toolkit installer puts the check here. No setting: the rest of the backend reads `~/.claude` too.
CHECK_SCRIPT = Path.home() / ".claude" / "skills" / "jois-init-docs-templates" / "check" / "check_init.py"

# The infra layer cannot import the domain, so it answers in its own small types; the service maps them.
UNKNOWN = "unknown"
KNOWN_STATUSES = frozenset({"up-to-date", "outdated", "not-set-up", "not-applicable"})
KNOWN_BLOCK_STATES = frozenset({"current", "stale", "missing"})


@dataclass(frozen=True)
class ReportBlock:
    file: str
    section: Optional[str]
    state: str


@dataclass(frozen=True)
class InitReport:
    status: str
    blocks: tuple[ReportBlock, ...] = ()


def _unknown() -> InitReport:
    return InitReport(status=UNKNOWN)


def _parse_blocks(raw: Any) -> Optional[tuple[ReportBlock, ...]]:
    """The blocks as dataclasses, or None when the list or any entry is not well formed."""
    if not isinstance(raw, list):
        return None
    blocks = []
    for entry in raw:
        if not isinstance(entry, dict):
            return None
        file, section, state = entry.get("file"), entry.get("section"), entry.get("state")
        if not isinstance(file, str) or not (section is None or isinstance(section, str)):
            return None
        if state not in KNOWN_BLOCK_STATES:
            return None
        blocks.append(ReportBlock(file=file, section=section, state=state))
    return tuple(blocks)


def parse_report(text: str, command: str) -> Optional[InitReport]:
    """The report as an InitReport, or None when it is not valid for `command`."""
    try:
        report = json.loads(text)
    except json.JSONDecodeError:
        return None
    if not isinstance(report, dict) or report.get("command") != command:
        return None
    status = report.get("status")
    if status not in KNOWN_STATUSES:
        return None
    blocks = _parse_blocks(report.get("blocks"))
    if blocks is None:
        return None
    return InitReport(status=status, blocks=blocks)


class InitCheckCli:
    def __init__(
        self,
        run: Callable[..., subprocess.CompletedProcess] = subprocess.run,
        script: Optional[Path] = None,
    ) -> None:
        self._run = run
        self._script = script if script is not None else CHECK_SCRIPT

    def available(self) -> bool:
        """Whether the toolkit's check is installed. The caller asks once per lookup, so a machine without
        it logs nothing per project."""
        return self._script.is_file()

    def check(self, project_path: str, command: str) -> InitReport:
        """The check's verdict for `command` ("opsx" or "docs") in the folder, or `unknown` on any failure."""
        name = Path(project_path).name
        try:
            result = self._run(
                [sys.executable, str(self._script), project_path, command],
                cwd=Path(project_path),
                capture_output=True,
                text=True,
                timeout=CHECK_TIMEOUT_SECONDS,
                creationflags=NO_WINDOW,
            )
        except (OSError, subprocess.TimeoutExpired) as err:
            log_event(
                logger, logging.WARNING, "init_check.failed", "The init check could not be run",
                command=command, name=name, error_type=type(err).__name__,
            )
            return _unknown()
        if result.returncode != 0:
            # The check's own error text is left out: it can hold paths.
            log_event(
                logger, logging.WARNING, "init_check.nonzero_exit", "The init check exited with an error",
                command=command, name=name, code=result.returncode,
            )
            return _unknown()
        parsed = parse_report(result.stdout, command)
        if parsed is None:
            log_event(
                logger, logging.WARNING, "init_check.unreadable_output", "The init check printed an unreadable report",
                command=command, name=name,
            )
            return _unknown()
        return parsed
