"""What an MCP key looks like once listed: no hash and no value."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional


@dataclass(frozen=True)
class KeyInfo:
    """A key as the list shows it. Times are ISO-8601 strings."""

    id: str
    name: str
    created_at: str
    last_used: Optional[str]
