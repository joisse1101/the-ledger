"""The pull request a finished session's branch led to, looked up with the GitHub CLI.

The folder comes from the session's own transcript, never from the request. Lookups are cached
(they run `gh`, which takes seconds) and a failure answers "no outcome" rather than an error."""

from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, Optional, Sequence

from app.infra.repo_cli import PrOutcome, RepoCli
from app.repositories import claude_transcripts
from app.services.errors import NotFound

CACHE_TTL_SECONDS = 300
# A lookup that found nothing or failed is retried sooner, so a pull request opened a minute ago shows soon.
MISS_TTL_SECONDS = 60
MAX_WORKERS = 4
# One report asks about at most this many branches; the rest show no outcome rather than make it wait.
MAX_LOOKUPS_PER_REPORT = 30
# A pull request "from main" says nothing about the task, so these branches have no outcome.
UNINFORMATIVE_BRANCHES = ("main", "master", "HEAD", "")

Key = tuple[str, str]


class OutcomeLookup:
    def __init__(
        self,
        cli: RepoCli,
        clock: Callable[[], float] = time.monotonic,
        ttl: float = CACHE_TTL_SECONDS,
        miss_ttl: float = MISS_TTL_SECONDS,
    ) -> None:
        self._cli = cli
        self._clock = clock
        self._ttl = ttl
        self._miss_ttl = miss_ttl
        self._cache: dict[Key, tuple[float, Optional[PrOutcome]]] = {}
        self._lock = threading.Lock()

    def lookup_all(self, keys: Sequence[Key]) -> dict[Key, Optional[PrOutcome]]:
        """One answer per distinct (folder, branch), looked up in parallel. Keys past the cap get None."""
        distinct = [key for key in dict.fromkeys(keys) if key[1] not in UNINFORMATIVE_BRANCHES]
        asked = distinct[:MAX_LOOKUPS_PER_REPORT]
        with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
            answers = dict(zip(asked, pool.map(self._lookup, asked)))
        return {key: answers.get(key) for key in keys}

    def clear(self) -> None:
        with self._lock:
            self._cache.clear()

    def _lookup(self, key: Key) -> Optional[PrOutcome]:
        with self._lock:
            cached = self._cache.get(key)
        if cached is not None and self._clock() < cached[0]:
            return cached[1]
        outcome = self._cli.pr_for_branch(*key)
        expires_at = self._clock() + (self._ttl if outcome else self._miss_ttl)
        with self._lock:
            self._cache[key] = (expires_at, outcome)
        return outcome


lookup = OutcomeLookup(RepoCli())


def clear_cache() -> None:
    lookup.clear()


def outcome_json(outcome: Optional[PrOutcome]) -> Optional[dict[str, Any]]:
    if outcome is None:
        return None
    return {"kind": "pull-request", "number": outcome.number, "state": outcome.state, "url": outcome.url}


def outcome_text(outcome: Optional[PrOutcome]) -> str:
    """The short words a report line carries, for example "PR #12 merged"; "" when there is none."""
    return f"PR #{outcome.number} {outcome.state}" if outcome else ""


def folder_key(cwd: str, branch: str) -> Key:
    return (cwd, branch)


def session_outcome(session_id: str) -> Optional[dict[str, Any]]:
    transcripts = claude_transcripts.load_transcripts([session_id])
    if not transcripts:
        raise NotFound(f"Unknown session {session_id}")
    transcript = transcripts[0]
    key = folder_key(transcript.cwd, transcript.git_branch)
    return outcome_json(lookup.lookup_all([key])[key])
