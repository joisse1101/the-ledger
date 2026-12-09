"""The MCP keys, kept in a small JSON file under `api/.ledger/`. Hashes only, never a key value."""

from __future__ import annotations

import json
import logging
import os
import threading
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Optional

from app.core import data_dir
from app.core.log_context import log_event
from app.repositories.json_file import write_json_atomic

logger = logging.getLogger(__name__)

PATH_ENV = "LEDGER_MCP_KEYS_PATH"


@dataclass(frozen=True)
class McpKey:
    """One MCP key. `hash` is the SHA-256 hex of the key; times are POSIX seconds."""

    id: str
    name: str
    hash: str
    created_at: float
    last_used: Optional[float]


def mcp_keys_path() -> Path:
    """The file from `LEDGER_MCP_KEYS_PATH`, else `mcp-keys.json` in the data folder's `.ledger/`."""
    configured = os.environ.get(PATH_ENV)
    return Path(configured) if configured else data_dir.ledger_dir() / "mcp-keys.json"


class McpKeyStore:
    """Reads and writes the key file. A save is a whole-file atomic write under a lock."""

    def __init__(self, path: Path) -> None:
        self._path = path
        self._lock = threading.Lock()

    def load(self) -> list[McpKey]:
        """Every stored key; an absent or unreadable file counts as no keys (unreadable logs)."""
        with self._lock:
            return self._read()

    def save(self, key: McpKey) -> None:
        """Add the key, or replace the one with the same id."""
        with self._lock:
            keys = [existing for existing in self._read() if existing.id != key.id]
            keys.append(key)
            self._write(keys)

    def remove(self, key_id: str) -> bool:
        """Delete the key; False when it was not stored."""
        with self._lock:
            keys = self._read()
            kept = [key for key in keys if key.id != key_id]
            if len(kept) == len(keys):
                return False
            self._write(kept)
            return True

    def _read(self) -> list[McpKey]:
        try:
            raw = json.loads(self._path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return []
        except (OSError, ValueError) as err:
            log_event(
                logger, logging.WARNING, "mcp_key.unreadable", "The MCP key file could not be read",
                name=self._path.name, error_type=type(err).__name__,
            )
            return []
        entries = raw.get("keys") if isinstance(raw, dict) else None
        keys: list[McpKey] = []
        for entry in entries if isinstance(entries, list) else []:
            try:
                keys.append(McpKey(**entry))
            except TypeError:
                log_event(
                    logger, logging.WARNING, "mcp_key.entry_skipped", "An MCP key entry was skipped",
                    name=self._path.name,
                )
        return keys

    def _write(self, keys: list[McpKey]) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        write_json_atomic(self._path, {"keys": [asdict(key) for key in keys]})
