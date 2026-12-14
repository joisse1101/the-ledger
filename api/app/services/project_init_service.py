"""Whether each project's OpenSpec and docs setup matches the current init templates.

Looked up per known project (never per requested path), in parallel, and cached: each check starts a
Python process. The toolkit's check decides every status; this module only runs and caches it."""

from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Callable

from app.domain.project_init import UNKNOWN, InitBlock, InitCheck, ProjectInitStatus
from app.infra.init_check_cli import InitCheckCli, InitReport
from app.repositories import claude_projects

CACHE_TTL_SECONDS = 300
# An entry with an unknown command is retried sooner, so installing the toolkit shows up quickly
# without a failing check being run again on every poll.
FAILURE_TTL_SECONDS = 60
MAX_WORKERS = 4


def _to_check(report: InitReport) -> InitCheck:
    return InitCheck(
        status=report.status,
        blocks=tuple(InitBlock(file=b.file, section=b.section, state=b.state) for b in report.blocks),
    )


class ProjectInitLookup:
    def __init__(
        self,
        cli: InitCheckCli,
        clock: Callable[[], float] = time.monotonic,
        ttl: float = CACHE_TTL_SECONDS,
        failure_ttl: float = FAILURE_TTL_SECONDS,
    ) -> None:
        self._cli = cli
        self._clock = clock
        self._ttl = ttl
        self._failure_ttl = failure_ttl
        self._cache: dict[str, tuple[float, ProjectInitStatus]] = {}
        self._lock = threading.Lock()

    def lookup_all(self, paths: list[str]) -> list[ProjectInitStatus]:
        """One entry per path, in order. Without the toolkit's check every entry is unknown and no process starts."""
        if not paths:
            return []
        if not self._cli.available():
            return [self._unknown(path) for path in paths]
        with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
            return list(pool.map(self._lookup, paths))

    def clear(self) -> None:
        """Forget every cached lookup, so the next call runs the check again."""
        with self._lock:
            self._cache.clear()

    def _lookup(self, path: str) -> ProjectInitStatus:
        with self._lock:
            cached = self._cache.get(path)
        if cached is not None and self._clock() < cached[0]:
            return cached[1]
        status = ProjectInitStatus(
            path=path, opsx=_to_check(self._cli.check(path, "opsx")), docs=_to_check(self._cli.check(path, "docs"))
        )
        expires_at = self._clock() + (self._ttl if status.complete else self._failure_ttl)
        with self._lock:
            self._cache[path] = (expires_at, status)
        return status

    @staticmethod
    def _unknown(path: str) -> ProjectInitStatus:
        return ProjectInitStatus(path=path, opsx=InitCheck(UNKNOWN), docs=InitCheck(UNKNOWN))


lookup = ProjectInitLookup(InitCheckCli())


def clear_cache() -> None:
    lookup.clear()


def list_project_init_statuses() -> list[ProjectInitStatus]:
    """Every project Claude Code knows, with its init status. The paths come from Claude Code's own
    configuration, so a client cannot point the check at a folder of its choosing."""
    return lookup.lookup_all([project.path for project in claude_projects.load_projects()])
