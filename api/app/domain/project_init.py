"""One project's OpenSpec and docs init status as the Projects page shows it."""

from __future__ import annotations

from dataclasses import dataclass

# The Ledger's own answer when the toolkit's check cannot give one; the check never prints it.
UNKNOWN = "unknown"


@dataclass(frozen=True)
class InitBlock:
    file: str
    section: str | None
    state: str


@dataclass(frozen=True)
class InitCheck:
    status: str
    blocks: tuple[InitBlock, ...] = ()


@dataclass(frozen=True)
class ProjectInitStatus:
    path: str
    opsx: InitCheck
    docs: InitCheck

    @property
    def complete(self) -> bool:
        """False when either command is unknown, so the entry is retried sooner."""
        return UNKNOWN not in (self.opsx.status, self.docs.status)
