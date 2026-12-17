"""The user's dashboard settings, kept in a small JSON file under `api/.ledger/`."""

from __future__ import annotations

import json
import logging
import os
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from app.core.checkpoint_settings import DEFAULT_CHECKPOINT_HOURS, validate_checkpoint_hours
from app.core.handover_settings import DEFAULT_HANDOVER_MINUTES, validate_handover_minutes
from app.core.remote_settings import DEFAULT_REMOTE_HOURS, validate_remote_hours
from app.core.session_status_settings import DEFAULT_QUIET_MINUTES, validate_quiet_minutes
from app.core.terminal_settings import DEFAULT_TERMINAL_MAX_SESSIONS, validate_terminal_max_sessions
from app.core.widget_settings import (
    DEFAULT_AFK_MINUTES,
    DEFAULT_BREAK_MINUTES,
    DEFAULT_MAX_PROJECTS,
    validate_afk_minutes,
    validate_break_minutes,
    validate_max_projects,
)
from app.core import data_dir
from app.core.log_context import log_event
from app.core.worktrees import normalize_folder
from app.repositories.json_file import write_json_atomic

logger = logging.getLogger(__name__)

WORKTREE_FOLDERS_KEY = "worktree_folders"
SCRATCH_FOLDERS_KEY = "scratch_folders"
DEFAULT_SCRATCH_FOLDERS = (".scratch",)
MAX_PROJECTS_KEY = "widget_max_projects"
AFK_MINUTES_KEY = "widget_afk_minutes"
BREAK_MINUTES_KEY = "widget_break_minutes"
REMOTE_HOURS_KEY = "remote_mode_hours"
TERMINAL_MAX_SESSIONS_KEY = "terminal_max_sessions"
QUIET_MINUTES_KEY = "session_quiet_minutes"
CHECKPOINT_HOURS_KEY = "checkpoint_interval_hours"
HANDOVER_MINUTES_KEY = "handover_after_minutes"

# `result` of settings.value_skipped: a stored number that fails its validation, and a folder entry that is not a usable path.
INVALID = "invalid"
INVALID_FOLDER = "invalid_folder"


@dataclass(frozen=True)
class _Loaded:
    """What a read of the file produced: the raw keys (to write back unchanged) and each setting."""

    raw: dict
    worktree_folders: tuple[str, ...]
    scratch_folders: tuple[str, ...]
    max_projects: int
    afk_minutes: int
    break_minutes: int
    remote_hours: int
    terminal_max_sessions: int
    quiet_minutes: int
    checkpoint_hours: int
    handover_minutes: int


# (path, mtime_ns, size) of the file last read, and what it held. Every transcript's project
# folder needs the folder list, so the file is re-read only when it changes.
_cache: Optional[tuple[tuple[str, int, int], _Loaded]] = None
# A save is a read-modify-write of the whole file; two at once (folders and widget) must not lose one.
_write_lock = threading.Lock()


def settings_path() -> Path:
    """The file from `LEDGER_SETTINGS_PATH`, else `settings.json` in the data folder's `.ledger/`."""
    configured = os.environ.get("LEDGER_SETTINGS_PATH")
    return Path(configured) if configured else data_dir.ledger_dir() / "settings.json"


class SettingsUnreadable(Exception):
    """The settings file exists but is not a readable JSON object; the message names the file."""


def _parse_raw(path: Path) -> dict:
    """The file's JSON object, or SettingsUnreadable."""
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as err:
        raise SettingsUnreadable(f"{path}: {err}") from err
    if not isinstance(raw, dict):
        raise SettingsUnreadable(f"{path}: not a JSON object")
    return raw


def _read_raw(path: Path) -> dict:
    """For reading: an unreadable file logs a warning and counts as empty, so the defaults apply."""
    try:
        return _parse_raw(path)
    except SettingsUnreadable as err:
        log_event(
            logger, logging.WARNING, "settings.unreadable", "The settings file could not be read",
            name=path.name, error_type=type(err.__cause__ or err).__name__,
        )
        return {}


def _log_value_skipped(setting: str, result: str) -> None:
    """One warning for a stored value that was left out; it names the setting and why, never the value."""
    log_event(
        logger, logging.WARNING, "settings.value_skipped", "A stored setting was skipped and its default used",
        setting=setting, result=result,
    )


def _folders_from(raw: dict, key: str = WORKTREE_FOLDERS_KEY) -> tuple[str, ...]:
    entries = raw.get(key, [])
    folders: list[str] = []
    for entry in entries if isinstance(entries, list) else []:
        try:
            folder = normalize_folder(entry) if isinstance(entry, str) else None
        except ValueError:
            folder = None
        if folder is None:
            _log_value_skipped(key, INVALID_FOLDER)
        elif folder not in folders:
            folders.append(folder)
    return tuple(folders)


def _scratch_folders_from(raw: dict) -> tuple[str, ...]:
    """The saved scratch folders; the default only while the key has never been saved."""
    if SCRATCH_FOLDERS_KEY not in raw:
        return DEFAULT_SCRATCH_FOLDERS
    return _folders_from(raw, SCRATCH_FOLDERS_KEY)


def _max_projects_from(raw: dict) -> int:
    if MAX_PROJECTS_KEY not in raw:
        return DEFAULT_MAX_PROJECTS
    try:
        return validate_max_projects(raw[MAX_PROJECTS_KEY])
    except ValueError:
        _log_value_skipped(MAX_PROJECTS_KEY, INVALID)
        return DEFAULT_MAX_PROJECTS


def _afk_minutes_from(raw: dict) -> int:
    if AFK_MINUTES_KEY not in raw:
        return DEFAULT_AFK_MINUTES
    try:
        return validate_afk_minutes(raw[AFK_MINUTES_KEY])
    except ValueError:
        _log_value_skipped(AFK_MINUTES_KEY, INVALID)
        return DEFAULT_AFK_MINUTES


def _break_minutes_from(raw: dict) -> int:
    if BREAK_MINUTES_KEY not in raw:
        return DEFAULT_BREAK_MINUTES
    try:
        return validate_break_minutes(raw[BREAK_MINUTES_KEY])
    except ValueError:
        _log_value_skipped(BREAK_MINUTES_KEY, INVALID)
        return DEFAULT_BREAK_MINUTES


def _remote_hours_from(raw: dict) -> int:
    if REMOTE_HOURS_KEY not in raw:
        return DEFAULT_REMOTE_HOURS
    try:
        return validate_remote_hours(raw[REMOTE_HOURS_KEY])
    except ValueError:
        _log_value_skipped(REMOTE_HOURS_KEY, INVALID)
        return DEFAULT_REMOTE_HOURS


def _terminal_max_sessions_from(raw: dict) -> int:
    if TERMINAL_MAX_SESSIONS_KEY not in raw:
        return DEFAULT_TERMINAL_MAX_SESSIONS
    try:
        return validate_terminal_max_sessions(raw[TERMINAL_MAX_SESSIONS_KEY])
    except ValueError:
        _log_value_skipped(TERMINAL_MAX_SESSIONS_KEY, INVALID)
        return DEFAULT_TERMINAL_MAX_SESSIONS


def _quiet_minutes_from(raw: dict) -> int:
    if QUIET_MINUTES_KEY not in raw:
        return DEFAULT_QUIET_MINUTES
    try:
        return validate_quiet_minutes(raw[QUIET_MINUTES_KEY])
    except ValueError:
        _log_value_skipped(QUIET_MINUTES_KEY, INVALID)
        return DEFAULT_QUIET_MINUTES


def _checkpoint_hours_from(raw: dict) -> int:
    if CHECKPOINT_HOURS_KEY not in raw:
        return DEFAULT_CHECKPOINT_HOURS
    try:
        return validate_checkpoint_hours(raw[CHECKPOINT_HOURS_KEY])
    except ValueError:
        _log_value_skipped(CHECKPOINT_HOURS_KEY, INVALID)
        return DEFAULT_CHECKPOINT_HOURS


def _handover_minutes_from(raw: dict) -> int:
    if HANDOVER_MINUTES_KEY not in raw:
        return DEFAULT_HANDOVER_MINUTES
    try:
        return validate_handover_minutes(raw[HANDOVER_MINUTES_KEY])
    except ValueError:
        _log_value_skipped(HANDOVER_MINUTES_KEY, INVALID)
        return DEFAULT_HANDOVER_MINUTES


def _load() -> _Loaded:
    global _cache
    path = settings_path()
    try:
        stat = path.stat()
    except FileNotFoundError:
        return _Loaded(
            raw={},
            worktree_folders=(),
            scratch_folders=DEFAULT_SCRATCH_FOLDERS,
            max_projects=DEFAULT_MAX_PROJECTS,
            afk_minutes=DEFAULT_AFK_MINUTES,
            break_minutes=DEFAULT_BREAK_MINUTES,
            remote_hours=DEFAULT_REMOTE_HOURS,
            terminal_max_sessions=DEFAULT_TERMINAL_MAX_SESSIONS,
            quiet_minutes=DEFAULT_QUIET_MINUTES,
            checkpoint_hours=DEFAULT_CHECKPOINT_HOURS,
            handover_minutes=DEFAULT_HANDOVER_MINUTES,
        )
    key = (str(path), stat.st_mtime_ns, stat.st_size)
    if _cache is None or _cache[0] != key:
        raw = _read_raw(path)
        _cache = (
            key,
            _Loaded(
                raw,
                _folders_from(raw),
                _scratch_folders_from(raw),
                _max_projects_from(raw),
                _afk_minutes_from(raw),
                _break_minutes_from(raw),
                _remote_hours_from(raw),
                _terminal_max_sessions_from(raw),
                _quiet_minutes_from(raw),
                _checkpoint_hours_from(raw),
                _handover_minutes_from(raw),
            ),
        )
    return _cache[1]


def load_worktree_folders() -> tuple[str, ...]:
    """The user's worktree folders (never the built-in one); empty when the file is missing or invalid."""
    return _load().worktree_folders


def load_scratch_folders() -> tuple[str, ...]:
    """The user's scratch folders; `.scratch` until the list is first saved, then exactly as saved."""
    return _load().scratch_folders


def load_max_projects() -> int:
    """How many projects the widget lists; the default when never set or not a valid number."""
    return _load().max_projects


def load_afk_minutes() -> int:
    """How long the widget's AFK switch stays on, in minutes; the default when never set or not valid."""
    return _load().afk_minutes


def load_break_minutes() -> int:
    """Minutes of work before the widget's break window opens; the default when never set or not valid."""
    return _load().break_minutes


def load_remote_hours() -> int:
    """How long Remote mode stays on once it is ready, in hours; the default when never set or not valid."""
    return _load().remote_hours


def load_terminal_max_sessions() -> int:
    """How many portal sessions may run at once; the default when never set or not valid."""
    return _load().terminal_max_sessions


def load_quiet_minutes() -> int:
    """Minutes of transcript silence before a working session shows Quiet; the default when never set or not valid."""
    return _load().quiet_minutes


def load_checkpoint_hours() -> int:
    """Hours between the Ledger's checkpoints (1 or 2); the default when never set or not valid."""
    return _load().checkpoint_hours


def load_handover_minutes() -> int:
    """Minutes in Your turn before the Ledger writes a handover; the default when never set or not valid."""
    return _load().handover_minutes


def _save_key(key: str, value: object) -> None:
    """Set one key and write the whole file back, keeping every other key as it is.

    Written atomically, so a crash never leaves half a file. Raises SettingsUnreadable, and writes
    nothing, when the file exists but cannot be read: saving over it would erase every other key.
    """
    global _cache
    path = settings_path()
    with _write_lock:
        raw = _parse_raw(path) if path.exists() else {}
        raw[key] = value
        path.parent.mkdir(parents=True, exist_ok=True)
        write_json_atomic(path, raw)
        _cache = None


def save_worktree_folders(folders: list[str]) -> None:
    """Replace the stored worktree folders."""
    _save_key(WORKTREE_FOLDERS_KEY, list(folders))


def save_scratch_folders(folders: list[str]) -> None:
    """Replace the stored scratch folders; an empty list is kept as empty."""
    _save_key(SCRATCH_FOLDERS_KEY, list(folders))


def save_max_projects(max_projects: int) -> None:
    """Replace the stored number of projects the widget lists."""
    _save_key(MAX_PROJECTS_KEY, max_projects)


def save_afk_minutes(afk_minutes: int) -> None:
    """Replace the stored minutes the widget's AFK switch stays on."""
    _save_key(AFK_MINUTES_KEY, afk_minutes)


def save_break_minutes(break_minutes: int) -> None:
    """Replace the stored minutes of work before the widget's break window opens."""
    _save_key(BREAK_MINUTES_KEY, break_minutes)


def save_remote_hours(remote_hours: int) -> None:
    """Replace the stored hours Remote mode stays on once it is ready."""
    _save_key(REMOTE_HOURS_KEY, remote_hours)


def save_terminal_max_sessions(terminal_max_sessions: int) -> None:
    """Replace the stored number of portal sessions that may run at once."""
    _save_key(TERMINAL_MAX_SESSIONS_KEY, terminal_max_sessions)


def save_quiet_minutes(quiet_minutes: int) -> None:
    """Replace the stored minutes of transcript silence before the Quiet warning shows."""
    _save_key(QUIET_MINUTES_KEY, quiet_minutes)


def save_checkpoint_hours(checkpoint_hours: int) -> None:
    """Replace the stored hours between checkpoints."""
    _save_key(CHECKPOINT_HOURS_KEY, checkpoint_hours)


def save_handover_minutes(handover_minutes: int) -> None:
    """Replace the stored minutes of Your turn before a handover is written."""
    _save_key(HANDOVER_MINUTES_KEY, handover_minutes)
