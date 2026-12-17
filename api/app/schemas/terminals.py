"""Request bodies and JSON shapes for the terminal routes."""

from __future__ import annotations

from dataclasses import asdict
from typing import Literal, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.terminal_host import DEFAULT_COLS, DEFAULT_ROWS, PERMISSION_MODES
from app.domain.new_worktree import NewWorktree
from app.domain.transcript_messages import Message
from app.domain.start_targets import MODE_NEW, REQUEST_MODES, StartTarget

MAX_DIMENSION = 1000


class NewWorktreeBody(BaseModel):
    """A worktree to create: a name and a type, never a path. The service checks both."""

    model_config = ConfigDict(extra="forbid")

    name: str
    type: str

    def to_request(self) -> NewWorktree:
        return NewWorktree(self.name, self.type)


class StartBody(BaseModel):
    """A start names a target the server offered and nothing else: a `path` or `cwd` field is refused.
    With `new_worktree`, the target is the project to create the worktree in."""

    model_config = ConfigDict(extra="forbid")

    target_id: str
    mode: str = MODE_NEW
    permission_mode: Optional[str] = None
    new_worktree: Optional[NewWorktreeBody] = None
    cols: int = Field(DEFAULT_COLS, ge=1, le=MAX_DIMENSION)
    rows: int = Field(DEFAULT_ROWS, ge=1, le=MAX_DIMENSION)

    @field_validator("mode")
    @classmethod
    def _known_mode(cls, mode: str) -> str:
        if mode not in REQUEST_MODES:
            raise ValueError(f"mode must be one of {', '.join(REQUEST_MODES)}")
        return mode

    @field_validator("permission_mode")
    @classmethod
    def _known_permission_mode(cls, value: Optional[str]) -> Optional[str]:
        if value is not None and value not in PERMISSION_MODES:
            raise ValueError(f"permission_mode must be one of {', '.join(PERMISSION_MODES)}")
        return value


class ResumeBody(BaseModel):
    """A resume names a session by id and nothing else: the server finds the folder."""

    model_config = ConfigDict(extra="forbid")

    session_id: str
    cols: int = Field(DEFAULT_COLS, ge=1, le=MAX_DIMENSION)
    rows: int = Field(DEFAULT_ROWS, ge=1, le=MAX_DIMENSION)

    @field_validator("session_id")
    @classmethod
    def _is_uuid(cls, session_id: str) -> str:
        try:
            UUID(session_id)
        except ValueError as err:
            raise ValueError("session_id must be a UUID") from err
        return session_id


class StartFreshBody(BaseModel):
    """A start fresh names nothing but the terminal size: the session comes from the URL and the server finds
    the folder, so a `path` field is refused."""

    model_config = ConfigDict(extra="forbid")

    cols: int = Field(DEFAULT_COLS, ge=1, le=MAX_DIMENSION)
    rows: int = Field(DEFAULT_ROWS, ge=1, le=MAX_DIMENSION)


def target_json(target: StartTarget, has_live_session: bool) -> dict:
    return {"id": target.id, "label": target.label, "kind": target.kind, "path": target.path,
            "project_path": target.project_path, "has_live_session": has_live_session}


class Changes(BaseModel):
    """A folder's uncommitted changes on a session row: files changed and lines added and removed.
    A clean tree is all zeros; a row whose folder is unknown, not a git work tree or failed has `null`."""

    files: int
    added: int
    removed: int


def session_row_json(row: dict) -> dict:
    """A row of the Terminals list as sent: the row's own fields (a portal row's `permission_mode`
    included) with `changes` shaped as `{files, added, removed}` or `null`. A row without `model` or
    `task_count` gets `null` and 0."""
    changes = row.get("changes")
    return {**row, "model": row.get("model"), "task_count": row.get("task_count", 0),
            "changes": Changes(**changes).model_dump() if changes is not None else None}


def ticket_json(ticket: str, expires_at: float) -> dict:
    return {"ticket": ticket, "expires_at": expires_at}


class TaskOutput(BaseModel):
    """One task's output: the text, whether it is the newest part only, and where it came from."""

    text: str
    truncated: bool
    source: Literal["file", "progress"]


ChangesReason = Literal["folder_missing", "not_a_repository", "no_baseline", "git_failed"]


class ChangedFileRow(BaseModel):
    path: str
    added: Optional[int]
    deleted: Optional[int]
    binary: bool
    committed: bool


class ChangesList(BaseModel):
    """What a session changed since it started. `reason` is null when `available`."""

    available: bool
    reason: Optional[ChangesReason]
    base_commit_short: Optional[str]
    files: list[ChangedFileRow]
    truncated: bool


class DiffLineRow(BaseModel):
    kind: Literal["context", "added", "removed"]
    old_no: Optional[int]
    new_no: Optional[int]
    text: str


class FileDiffBody(BaseModel):
    """One file's diff as hunks of lines. `reason` is null when `available`."""

    available: bool
    reason: Optional[ChangesReason]
    path: str
    binary: bool
    hunks: list[list[DiffLineRow]]
    truncated: bool


def history_json(messages: list[Message], next_before: Optional[int]) -> dict:
    """A page of the saved conversation, oldest first; `next_before` is the cursor of the next older page."""
    return {"entries": [{key: value for key, value in asdict(m).items() if value is not None} for m in messages],
            "next_before": next_before}
