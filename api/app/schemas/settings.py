"""The JSON shape of the settings, and the body that saves them."""

from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, Field

from app.core.worktrees import WorktreeFolder


class WidgetSettingsRequest(BaseModel):
    # Left unchecked here: the service validates it, so a bad value answers with a readable reason
    # rather than a schema error.
    max_projects: Optional[object] = None
    afk_minutes: Optional[object] = None
    break_minutes: Optional[object] = None


class RemoteSettingsRequest(BaseModel):
    # Unchecked here for the same reason as the widget numbers.
    duration_hours: Optional[object] = None


class TerminalSettingsRequest(BaseModel):
    # Unchecked here for the same reason as the widget numbers.
    max_sessions: Optional[object] = None


class SessionStatusSettingsRequest(BaseModel):
    # Unchecked here for the same reason as the widget numbers.
    quiet_minutes: Optional[object] = None


class CheckpointSettingsRequest(BaseModel):
    # Unchecked here for the same reason as the widget numbers.
    interval_hours: Optional[object] = None


class HandoverSettingsRequest(BaseModel):
    # Unchecked here for the same reason as the widget numbers.
    after_minutes: Optional[object] = None


class SettingsRequest(BaseModel):
    # Each part is optional, and a part that is left out stays as it was.
    # The user's folders only; the built-in one is always included and never sent.
    worktree_folders: Optional[list[str]] = Field(default=None, max_length=100)
    # Scratch folders hold throwaway runs; none is built in, so the list is sent whole, empty included.
    scratch_folders: Optional[list[str]] = Field(default=None, max_length=100)
    widget: Optional[WidgetSettingsRequest] = None
    remote: Optional[RemoteSettingsRequest] = None
    terminals: Optional[TerminalSettingsRequest] = None
    session_status: Optional[SessionStatusSettingsRequest] = None
    checkpoints: Optional[CheckpointSettingsRequest] = None
    handover: Optional[HandoverSettingsRequest] = None


def settings_body(
    folders: list[WorktreeFolder],
    scratch_folders: list[WorktreeFolder],
    max_projects: int,
    afk_minutes: int,
    break_minutes: int,
    remote_hours: int,
    terminal_max_sessions: int,
    quiet_minutes: int,
    checkpoint_hours: int = 1,
    handover_minutes: int = 20,
) -> dict:
    return {
        "worktree_folders": [{"path": f.path, "built_in": f.built_in} for f in folders],
        "scratch_folders": [{"path": f.path, "built_in": f.built_in} for f in scratch_folders],
        "widget": {"max_projects": max_projects, "afk_minutes": afk_minutes, "break_minutes": break_minutes},
        "remote": {"duration_hours": remote_hours},
        "terminals": {"max_sessions": terminal_max_sessions},
        "session_status": {"quiet_minutes": quiet_minutes},
        "checkpoints": {"interval_hours": checkpoint_hours},
        "handover": {"after_minutes": handover_minutes},
    }
