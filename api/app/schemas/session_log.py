"""Request bodies of the session-log routes."""

from __future__ import annotations

from datetime import date
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.follow_ups import NOTE_MAX, FlagKind, GithubIssueBody, HandoverPoint, IssueLinks


class CheckpointBody(BaseModel):
    summary: str = Field(default="", max_length=20000)
    source: str = "ledger"
    state: str = "ok"
    through_line: Optional[int] = Field(default=None, ge=0)
    error: str = Field(default="", max_length=2000)


class HandoverBody(BaseModel):
    text: str = Field(max_length=50000)
    pointer: str = Field(default="", max_length=1000)


class MessageFlagBody(BaseModel):
    """Flag one message. The server reads the message's text itself; the request never carries it."""

    model_config = ConfigDict(extra="forbid")

    index: int = Field(ge=0)
    kind: FlagKind
    note: str = Field(default="", max_length=NOTE_MAX)
    github_issue: Optional[GithubIssueBody] = None
    issue_links: IssueLinks = Field(default_factory=list)


class CheckpointFlagBody(BaseModel):
    """Flag one row of the checkpoint history: a checkpoint by id, or the Started row. The server reads the
    row's text itself."""

    model_config = ConfigDict(extra="forbid")

    checkpoint_id: Optional[int] = Field(default=None, ge=1)
    started: bool = False
    kind: FlagKind
    note: str = Field(default="", max_length=NOTE_MAX)
    github_issue: Optional[GithubIssueBody] = None
    issue_links: IssueLinks = Field(default_factory=list)


class CheckpointFlagNoteBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    note: str = Field(max_length=NOTE_MAX)


class NoteBody(BaseModel):
    """A manual note. Only `text` is required. `remind_on` is a day, `YYYY-MM-DD`, stored as 08:00 local of that
    day."""

    model_config = ConfigDict(extra="forbid")

    text: str = Field(max_length=20000)
    kind: Literal["log", "thought"] = "thought"
    session_id: Optional[str] = Field(default=None, pattern=r"^[A-Za-z0-9-]{1,64}$")
    next_action: str = Field(default="", max_length=2000)
    remind_on: Optional[date] = None


class NoteUpdateBody(BaseModel):
    """Edit a saved note: only the fields sent change, and null clears `session_id` or `remind_on`."""

    model_config = ConfigDict(extra="forbid")

    text: Optional[str] = Field(default=None, max_length=20000)
    session_id: Optional[str] = Field(default=None, pattern=r"^[A-Za-z0-9-]{1,64}$")
    next_action: Optional[str] = Field(default=None, max_length=2000)
    remind_on: Optional[date] = None


class SnoozeBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    until: Literal["hour", "tomorrow"]


class ReportRangeBody(BaseModel):
    """The progress report's range filters, as `GET /api/progress-report` takes them."""

    range: Optional[str] = None
    months: list[str] = Field(default_factory=list, max_length=24)
    project: list[str] = Field(default_factory=list, max_length=200)
    status: str = "all"
    flagged_only: bool = False
    session_ids: Optional[list[str]] = Field(default=None, max_length=500)


class ConfirmedBody(BaseModel):
    """A Claude run starts only when the body says the user confirmed it: anything else is refused as invalid."""

    confirmed: Literal[True]


class HandoverEstimateBody(BaseModel):
    """What the user says about where the work stopped; both are optional."""

    note: str = Field(default="", max_length=NOTE_MAX)
    point: Optional[HandoverPoint] = None


class HandoverWriteBody(ConfirmedBody, HandoverEstimateBody):
    pass


class SummariseMissingBody(ReportRangeBody):
    """The report's range filters (and optional `session_ids`) plus the confirmation."""

    confirmed: Literal[True]
