"""Request bodies of the session-log routes."""

from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, ConfigDict, Field

from app.core.terminal_host import DEFAULT_COLS, DEFAULT_ROWS
from app.schemas.terminals import NewWorktreeBody

MAX_DIMENSION = 1000


class CheckpointBody(BaseModel):
    summary: str = Field(default="", max_length=20000)
    source: str = "ledger"
    state: str = "ok"
    through_line: Optional[int] = Field(default=None, ge=0)
    error: str = Field(default="", max_length=2000)


class HandoverBody(BaseModel):
    text: str = Field(max_length=50000)
    pointer: str = Field(default="", max_length=1000)


class ResumeFromHandoverBody(BaseModel):
    """Only the terminal's size: the folder, branch and seed all come from the server's own records."""

    model_config = ConfigDict(extra="forbid")

    cols: int = Field(DEFAULT_COLS, ge=1, le=MAX_DIMENSION)
    rows: int = Field(DEFAULT_ROWS, ge=1, le=MAX_DIMENSION)


class IssueBody(BaseModel):
    kind: str
    title: str = Field(max_length=300)
    description: str = Field(default="", max_length=20000)
    repo: str = Field(default="", max_length=500)
    session_id: Optional[str] = Field(default=None, pattern=r"^[A-Za-z0-9-]{1,64}$")
    issue_url: str = Field(default="", max_length=1000)


class IssueUpdateBody(BaseModel):
    status: Optional[str] = None
    issue_url: Optional[str] = Field(default=None, max_length=1000)


class IssueLinkBody(BaseModel):
    session_id: str = Field(pattern=r"^[A-Za-z0-9-]{1,64}$")
    role: str = "working"


class IssueDraftBody(BaseModel):
    note: str = Field(max_length=20000)
    session_id: Optional[str] = Field(default=None, pattern=r"^[A-Za-z0-9-]{1,64}$")


class IssueStartBody(BaseModel):
    """A start names a target the server offered, never a path."""

    model_config = ConfigDict(extra="forbid")

    target_id: str
    prompt: str = Field(max_length=20000)
    new_worktree: Optional[NewWorktreeBody] = None
    cols: int = Field(DEFAULT_COLS, ge=1, le=MAX_DIMENSION)
    rows: int = Field(DEFAULT_ROWS, ge=1, le=MAX_DIMENSION)


class IssueWriteBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target_id: str
    title: str = Field(max_length=300)
    body: str = Field(default="", max_length=20000)
