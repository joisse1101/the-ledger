"""The folder that holds the backend's `.ledger` and `.history` state folders."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Mapping, Optional

from app.core import instance

DATA_DIR_ENV = "LEDGER_DATA_DIR"
LEDGER_FOLDER = ".ledger"
HISTORY_FOLDER = ".history"

API_DIR = Path(__file__).resolve().parents[2]


def data_dir(environ: Optional[Mapping[str, str]] = None, root: Optional[Path] = None) -> Path:
    """The first of: `LEDGER_DATA_DIR`, `<stable home>/data` for the stable copy, the `api/` folder.

    - `root` is the repo root whose manifest decides the role (default: this copy's own).
    """
    env = os.environ if environ is None else environ
    configured = env.get(DATA_DIR_ENV)
    if configured:
        return Path(configured)
    if instance.is_stable(root):
        return instance.stable_home(env) / "data"
    return API_DIR


def ledger_dir(environ: Optional[Mapping[str, str]] = None, root: Optional[Path] = None) -> Path:
    """`.ledger` inside the data folder: settings, devices, dropped files, terminal-host state."""
    return data_dir(environ, root) / LEDGER_FOLDER


def history_dir(environ: Optional[Mapping[str, str]] = None, root: Optional[Path] = None) -> Path:
    """`.history` inside the data folder: the durable transcript store and its backup log."""
    return data_dir(environ, root) / HISTORY_FOLDER
