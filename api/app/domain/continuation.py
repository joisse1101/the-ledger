"""Which session likely continued a handover: one of the same project that started after it and edited a file
the handed-over session also edited.

Pure rules: no store, no clock.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Iterable, Optional


@dataclass(frozen=True)
class Handover:
    session_id: str  # the handed-over session
    project: str
    written_at: datetime
    files: frozenset[str]  # the files that session edited, as paths inside the repo
    passed_over: frozenset[str] = frozenset()  # sessions never to suggest for it


@dataclass(frozen=True)
class Candidate:
    session_id: str
    project: str
    started_at: Optional[datetime]
    files: frozenset[str]
    is_child: bool = False  # a helper session another session started


@dataclass(frozen=True)
class Match:
    session_id: str
    shared: frozenset[str]


def best_match(handover: Handover, candidates: Iterable[Candidate]) -> Optional[Match]:
    """The candidate that shares the most files with the handover, then the one that started first; None when
    none shares one."""
    found = []
    for candidate in candidates:
        if (
            candidate.is_child
            or candidate.session_id == handover.session_id
            or candidate.session_id in handover.passed_over
            or candidate.project != handover.project
            or candidate.started_at is None
            or candidate.started_at <= handover.written_at
        ):
            continue
        shared = handover.files & candidate.files
        if shared:
            found.append((-len(shared), candidate.started_at, candidate.session_id, shared))
    if not found:
        return None
    _, _, session_id, shared = min(found, key=lambda item: item[:3])
    return Match(session_id, shared)
