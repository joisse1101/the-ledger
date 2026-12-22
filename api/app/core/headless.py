"""Headless runs the Ledger starts itself (summaries and handovers the user starts).

They run in one dedicated folder under the data folder and carry an environment marker, so the session
scanner, the live registry reader and the Claude Code hooks can tell them from the user's own sessions.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Optional

from app.core import data_dir

HEADLESS_ENV = "LEDGER_HEADLESS"
HEADLESS_FOLDER = "summariser"


def headless_dir() -> Path:
    """The working folder of the Ledger's own headless runs: `summariser` in the data folder's `.ledger/`."""
    return data_dir.ledger_dir() / HEADLESS_FOLDER


def _normal(path: str) -> str:
    return os.path.normcase(os.path.abspath(path))


def is_headless_cwd(cwd: Optional[str]) -> bool:
    """True when `cwd` is the headless folder or inside it. Path text only; nothing is read from disk."""
    if not cwd:
        return False
    root, candidate = _normal(str(headless_dir())), _normal(cwd)
    return candidate == root or candidate.startswith(root + os.sep)
