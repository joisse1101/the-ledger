"""Which copy of the app this is: the installed stable copy or a dev copy (a checkout or worktree)."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Mapping, Optional

MANIFEST_NAME = "ledger-release.json"
STABLE_HOME_ENV = "LEDGER_STABLE_HOME"
ROLE_STABLE = "stable"
ROLE_DEV = "dev"

# The folder that holds api/, web/ and the manifest. Functions take `root` so tests can point elsewhere.
REPO_ROOT = Path(__file__).resolve().parents[3]


@dataclass(frozen=True)
class Instance:
    """The copy's role, and the version and commit its manifest records (None for a dev copy)."""

    role: str
    version: Optional[str]
    commit: Optional[str]


def _string_or_none(value: object) -> Optional[str]:
    return value if isinstance(value, str) and value else None


def current(root: Optional[Path] = None) -> Instance:
    """Stable when `<root>/ledger-release.json` exists, else dev.

    - An unreadable manifest still makes the copy stable, with no version or commit.
    """
    manifest = (root or REPO_ROOT) / MANIFEST_NAME
    if not manifest.is_file():
        return Instance(ROLE_DEV, None, None)
    try:
        data = json.loads(manifest.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = None
    if not isinstance(data, dict):
        return Instance(ROLE_STABLE, None, None)
    return Instance(ROLE_STABLE, _string_or_none(data.get("version")), _string_or_none(data.get("commit")))


def role(root: Optional[Path] = None) -> str:
    return current(root).role


def is_stable(root: Optional[Path] = None) -> bool:
    return role(root) == ROLE_STABLE


def stable_home(environ: Optional[Mapping[str, str]] = None) -> Path:
    """`LEDGER_STABLE_HOME`, else the `Ledger` folder in LOCALAPPDATA."""
    env = os.environ if environ is None else environ
    configured = env.get(STABLE_HOME_ENV)
    if configured:
        return Path(configured)
    local = env.get("LOCALAPPDATA")
    base = Path(local) if local else Path.home() / "AppData" / "Local"
    return base / "Ledger"


def stable_installed(environ: Optional[Mapping[str, str]] = None) -> bool:
    """Whether `<stable home>/app/current` holds a release manifest."""
    return (stable_home(environ) / "app" / "current" / MANIFEST_NAME).is_file()
