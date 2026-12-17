"""Dashboard settings: the worktree and scratch folder lists, and applying a saved list to both stores at once."""

from __future__ import annotations

import logging
from typing import Optional

from app import refresh
from app.core.checkpoint_settings import validate_checkpoint_hours
from app.core.handover_settings import validate_handover_minutes
from app.core.log_context import log_event
from app.core.remote_settings import validate_remote_hours
from app.core.session_status_settings import validate_quiet_minutes
from app.core.terminal_settings import validate_terminal_max_sessions
from app.core.widget_settings import validate_afk_minutes, validate_break_minutes, validate_max_projects
from app.core.worktrees import BUILT_IN_FOLDER, WorktreeFolder, normalize_folder
from app.repositories import settings_store
from app.repositories.db import history, snapshot
from app.services.errors import InvalidInput, OperationFailed

logger = logging.getLogger(__name__)

SECONDS_PER_HOUR = 3600


def get_worktree_folders() -> list[WorktreeFolder]:
    """The built-in folder first, then the user's, in the order they were added."""
    return [WorktreeFolder(BUILT_IN_FOLDER, True)] + [
        WorktreeFolder(folder, False) for folder in settings_store.load_worktree_folders()
    ]


def get_scratch_folders() -> list[WorktreeFolder]:
    """The user's scratch folders in the order they were added; none is built in, so each is removable."""
    return [WorktreeFolder(folder, False) for folder in settings_store.load_scratch_folders()]


def _normalised_unique(raw_folders: list[str]) -> list[str]:
    folders: list[str] = []
    for raw in raw_folders:
        try:
            folder = normalize_folder(raw)
        except ValueError as err:
            raise InvalidInput(f"'{raw}': {err}") from err
        if folder in folders:
            raise InvalidInput(f"'{folder}' is already listed.")
        folders.append(folder)
    return folders


def _validated(raw_folders: list[str], saved_scratch: list[str], sent_scratch: Optional[list[str]]) -> list[str]:
    folders = _normalised_unique(raw_folders)
    scratch = saved_scratch if sent_scratch is None else _normalised_unique(sent_scratch)
    for folder in folders:
        if folder == BUILT_IN_FOLDER:
            raise InvalidInput(f"'{folder}' is already listed.")
        if folder in scratch:
            raise InvalidInput(f"'{folder}' is already a scratch folder.")
    return folders


def _validated_scratch(
    raw_folders: list[str], saved_worktree: list[str], sent_worktree: Optional[list[str]]
) -> list[str]:
    folders = _normalised_unique(raw_folders)
    worktree = saved_worktree if sent_worktree is None else _normalised_unique(sent_worktree)
    for folder in folders:
        if folder == BUILT_IN_FOLDER or folder in worktree:
            raise InvalidInput(f"'{folder}' is already a worktree folder.")
    return folders


def get_max_projects() -> int:
    return settings_store.load_max_projects()


def _validated_max_projects(raw: object) -> int:
    try:
        return validate_max_projects(raw)
    except ValueError as err:
        raise InvalidInput(str(err)) from err


def get_afk_minutes() -> int:
    return settings_store.load_afk_minutes()


def _validated_afk_minutes(raw: object) -> int:
    try:
        return validate_afk_minutes(raw)
    except ValueError as err:
        raise InvalidInput(str(err)) from err


def get_break_minutes() -> int:
    return settings_store.load_break_minutes()


def _validated_break_minutes(raw: object) -> int:
    try:
        return validate_break_minutes(raw)
    except ValueError as err:
        raise InvalidInput(str(err)) from err


def get_remote_mode_hours() -> int:
    return settings_store.load_remote_hours()


def get_remote_mode_seconds() -> int:
    """How long Remote mode stays on once it is ready, in seconds: the one place hours become seconds."""
    return get_remote_mode_hours() * SECONDS_PER_HOUR


def _validated_remote_hours(raw: object) -> int:
    try:
        return validate_remote_hours(raw)
    except ValueError as err:
        raise InvalidInput(str(err)) from err


def get_terminal_max_sessions() -> int:
    return settings_store.load_terminal_max_sessions()


def _validated_terminal_max_sessions(raw: object) -> int:
    try:
        return validate_terminal_max_sessions(raw)
    except ValueError as err:
        raise InvalidInput(str(err)) from err


def get_quiet_minutes() -> int:
    return settings_store.load_quiet_minutes()


def _validated_quiet_minutes(raw: object) -> int:
    try:
        return validate_quiet_minutes(raw)
    except ValueError as err:
        raise InvalidInput(str(err)) from err


def get_checkpoint_hours() -> int:
    return settings_store.load_checkpoint_hours()


def _validated_checkpoint_hours(raw: object) -> int:
    try:
        return validate_checkpoint_hours(raw)
    except ValueError as err:
        raise InvalidInput(str(err)) from err


def get_handover_minutes() -> int:
    return settings_store.load_handover_minutes()


def _validated_handover_minutes(raw: object) -> int:
    try:
        return validate_handover_minutes(raw)
    except ValueError as err:
        raise InvalidInput(str(err)) from err


def _apply_folders(worktree_folders: Optional[list[str]], scratch_folders: Optional[list[str]]) -> None:
    """Replace whichever folder lists were sent, then bring history and the snapshot in line before returning.

    History is reconciled before the rescan, so the rescan's live rows land on reconciled history.
    Both run under the refresh lock, so the timer's rescan can't interleave with a half-applied save.
    """
    with refresh.lock:
        if worktree_folders is not None:
            settings_store.save_worktree_folders(worktree_folders)
        if scratch_folders is not None:
            settings_store.save_scratch_folders(scratch_folders)
        history.correct_placement_rows()
        snapshot.refresh()


def _log_save_refused(err: settings_store.SettingsUnreadable) -> None:
    """The error's type only: its text names the settings file's path."""
    log_event(
        logger, logging.WARNING, "settings.save_refused", "A settings save was refused: the file cannot be read",
        error_type=type(err.__cause__ or err).__name__,
    )


def save_settings(
    raw_folders: Optional[list[str]],
    raw_max_projects: Optional[object],
    raw_afk_minutes: Optional[object] = None,
    raw_break_minutes: Optional[object] = None,
    raw_remote_hours: Optional[object] = None,
    raw_scratch_folders: Optional[list[str]] = None,
    raw_terminal_max_sessions: Optional[object] = None,
    raw_quiet_minutes: Optional[object] = None,
    raw_checkpoint_hours: Optional[object] = None,
    raw_handover_minutes: Optional[object] = None,
) -> None:
    """Save whichever settings were sent; the others stay as they are.

    Everything is validated before anything is saved, so a bad value never leaves a half-applied
    request. A folder may be in only one list, checked against the other list as sent, else as saved. The widget's numbers are display preferences: saving them does not touch history or the snapshot.
    """
    try:
        saved_worktree = list(settings_store.load_worktree_folders())
        saved_scratch = list(settings_store.load_scratch_folders())
    except settings_store.SettingsUnreadable as err:
        _log_save_refused(err)
        raise OperationFailed(f"The settings file can't be read, so nothing was saved. Fix or delete it: {err}") from err
    folders = None if raw_folders is None else _validated(raw_folders, saved_scratch, raw_scratch_folders)
    scratch_folders = (
        None if raw_scratch_folders is None else _validated_scratch(raw_scratch_folders, saved_worktree, raw_folders)
    )
    max_projects = None if raw_max_projects is None else _validated_max_projects(raw_max_projects)
    afk_minutes = None if raw_afk_minutes is None else _validated_afk_minutes(raw_afk_minutes)
    break_minutes = None if raw_break_minutes is None else _validated_break_minutes(raw_break_minutes)
    remote_hours = None if raw_remote_hours is None else _validated_remote_hours(raw_remote_hours)
    terminal_max_sessions = (
        None if raw_terminal_max_sessions is None else _validated_terminal_max_sessions(raw_terminal_max_sessions)
    )
    quiet_minutes = None if raw_quiet_minutes is None else _validated_quiet_minutes(raw_quiet_minutes)
    checkpoint_hours = None if raw_checkpoint_hours is None else _validated_checkpoint_hours(raw_checkpoint_hours)
    handover_minutes = None if raw_handover_minutes is None else _validated_handover_minutes(raw_handover_minutes)
    try:
        if max_projects is not None:
            settings_store.save_max_projects(max_projects)
        if afk_minutes is not None:
            settings_store.save_afk_minutes(afk_minutes)
        if break_minutes is not None:
            settings_store.save_break_minutes(break_minutes)
        if remote_hours is not None:
            settings_store.save_remote_hours(remote_hours)
        if terminal_max_sessions is not None:
            settings_store.save_terminal_max_sessions(terminal_max_sessions)
        if quiet_minutes is not None:
            settings_store.save_quiet_minutes(quiet_minutes)
        if checkpoint_hours is not None:
            settings_store.save_checkpoint_hours(checkpoint_hours)
        if handover_minutes is not None:
            settings_store.save_handover_minutes(handover_minutes)
        if folders is not None or scratch_folders is not None:
            _apply_folders(folders, scratch_folders)
    except settings_store.SettingsUnreadable as err:
        _log_save_refused(err)
        raise OperationFailed(f"The settings file can't be read, so nothing was saved. Fix or delete it: {err}") from err
    # The names of what was saved, never the values: a worktree folder can be a user's own path.
    changed = [
        key
        for key, saved in (
            (settings_store.WORKTREE_FOLDERS_KEY, folders),
            (settings_store.SCRATCH_FOLDERS_KEY, scratch_folders),
            (settings_store.MAX_PROJECTS_KEY, max_projects),
            (settings_store.AFK_MINUTES_KEY, afk_minutes),
            (settings_store.BREAK_MINUTES_KEY, break_minutes),
            (settings_store.REMOTE_HOURS_KEY, remote_hours),
            (settings_store.TERMINAL_MAX_SESSIONS_KEY, terminal_max_sessions),
            (settings_store.QUIET_MINUTES_KEY, quiet_minutes),
            (settings_store.CHECKPOINT_HOURS_KEY, checkpoint_hours),
            (settings_store.HANDOVER_MINUTES_KEY, handover_minutes),
        )
        if saved is not None
    ]
    log_event(logger, logging.INFO, "settings.save", "Settings saved", changed=changed)
