"""The paired devices, kept in a small JSON file under `api/.ledger/`. Public keys only."""

from __future__ import annotations

import json
import logging
import os
import threading
from dataclasses import asdict, dataclass
from pathlib import Path

from app.core import data_dir
from app.core.log_context import log_event
from app.repositories.json_file import write_json_atomic

logger = logging.getLogger(__name__)

PATH_ENV = "LEDGER_DEVICES_PATH"


@dataclass(frozen=True)
class Device:
    """One paired device. Times are POSIX seconds."""

    id: str
    name: str
    public_key_jwk: dict
    paired_at: float
    last_seen: float


def devices_path() -> Path:
    """The file from `LEDGER_DEVICES_PATH`, else `devices.json` in the data folder's `.ledger/`."""
    configured = os.environ.get(PATH_ENV)
    return Path(configured) if configured else data_dir.ledger_dir() / "devices.json"


class DeviceStore:
    """Reads and writes the device file. A save is a whole-file atomic write under a lock."""

    def __init__(self, path: Path) -> None:
        self._path = path
        self._lock = threading.Lock()

    def load(self) -> list[Device]:
        """Every stored device; an absent or unreadable file counts as no devices (unreadable logs)."""
        with self._lock:
            return self._read()

    def save(self, device: Device) -> None:
        """Add the device, or replace the one with the same id."""
        with self._lock:
            devices = [existing for existing in self._read() if existing.id != device.id]
            devices.append(device)
            self._write(devices)

    def remove(self, device_id: str) -> bool:
        """Delete the device; False when it was not stored."""
        with self._lock:
            devices = self._read()
            kept = [device for device in devices if device.id != device_id]
            if len(kept) == len(devices):
                return False
            self._write(kept)
            return True

    def _read(self) -> list[Device]:
        try:
            raw = json.loads(self._path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return []
        except (OSError, ValueError) as err:
            log_event(
                logger, logging.WARNING, "device_store.unreadable", "The paired-device file could not be read",
                name=self._path.name, error_type=type(err).__name__,
            )
            return []
        entries = raw.get("devices") if isinstance(raw, dict) else None
        devices: list[Device] = []
        for entry in entries if isinstance(entries, list) else []:
            try:
                devices.append(Device(**entry))
            except TypeError:
                log_event(
                    logger, logging.WARNING, "device_store.entry_skipped", "A paired-device entry was skipped",
                    name=self._path.name,
                )
        return devices

    def _write(self, devices: list[Device]) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        write_json_atomic(self._path, {"devices": [asdict(device) for device in devices]})
