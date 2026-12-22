"""Request bodies of the session-log routes."""

from __future__ import annotations

from datetime import date
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


class CheckpointBody(BaseModel):
    summary: str = Field(default="", max_length=20000)
    source: str = "ledger"
    state: str = "ok"
    through_line: Optional[int] = Field(default=None, ge=0)
    error: str = Field(default="", max_length=2000)


class HandoverBody(BaseModel):
    text: str = Field(max_length=50000)
    pointer: str = Field(default="", max_length=1000)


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
    message_index: Optional[int] = Field(default=None, ge=0)


class IssueWriteBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target_id: str
    title: str = Field(max_length=300)
    body: str = Field(default="", max_length=20000)


class MessageFlagBody(BaseModel):
    """Flag one message. The server reads the message's text itself; the request never carries it."""

    model_config = ConfigDict(extra="forbid")

    index: int = Field(ge=0)
    ending: Literal["bookmark", "prompt", "issue"]
    note: str = Field(default="", max_length=2000)
    target_id: str = Field(default="", max_length=100)
    title: str = Field(default="", max_length=300)
    body: str = Field(default="", max_length=20000)


class FlagIssueBody(BaseModel):
    """Tag a flag to an existing issue. `evidence_note` starts as the flag's own note when left out."""

    model_config = ConfigDict(extra="forbid")

    issue_id: int = Field(ge=1)
    evidence_note: Optional[str] = Field(default=None, max_length=2000)


class CheckpointFlagBody(BaseModel):
    """Flag one row of the checkpoint history: a checkpoint by id, or the Started row. The server reads the
    row's text itself. A note over 140 characters is refused as invalid."""

    model_config = ConfigDict(extra="forbid")

    checkpoint_id: Optional[int] = Field(default=None, ge=1)
    started: bool = False
    note: str = Field(default="", max_length=140)


class CheckpointFlagNoteBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    note: str = Field(max_length=140)


class RaiseIssueBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(max_length=300)


class NoteBody(BaseModel):
    """A manual note. Only `text` is required. `repo` is the label chosen from the repo targets (an Issue note
    needs one); `remind_on` is a day, `YYYY-MM-DD`, stored as 08:00 local of that day."""

    model_config = ConfigDict(extra="forbid")

    text: str = Field(max_length=20000)
    kind: Literal["log", "issue", "thought"] = "thought"
    session_id: Optional[str] = Field(default=None, pattern=r"^[A-Za-z0-9-]{1,64}$")
    issue_id: Optional[int] = Field(default=None, ge=1)
    repo: str = Field(default="", max_length=500)
    next_action: str = Field(default="", max_length=2000)
    remind_on: Optional[date] = None


class NoteUpdateBody(BaseModel):
    """Edit a saved note: only the fields sent change, and null clears `session_id`, `issue_id` or `remind_on`."""

    model_config = ConfigDict(extra="forbid")

    text: Optional[str] = Field(default=None, max_length=20000)
    session_id: Optional[str] = Field(default=None, pattern=r"^[A-Za-z0-9-]{1,64}$")
    issue_id: Optional[int] = Field(default=None, ge=1)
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


class SummariseMissingBody(ReportRangeBody):
    """The report's range filters (and optional `session_ids`) plus the confirmation."""

    confirmed: Literal[True]
