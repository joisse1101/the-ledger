"""Request bodies of the follow-up routes."""

from __future__ import annotations

from typing import Annotated, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.linked_issue import LINK_MAX, TEXT_MAX
from app.schemas.common import SESSION_ID_PATTERN

# The kinds the user can flag with. A handover's follow-up comes only from a handover.
FlagKind = Literal["fix-later", "bookmark"]

# The longest note a flag or a handover takes.
NOTE_MAX = 20_000

# Full issue links a page sends back.
IssueLinks = Annotated[list[Annotated[str, Field(max_length=TEXT_MAX)]], Field(max_length=LINK_MAX)]


class GithubIssueBody(BaseModel):
    """The GitHub issue to create, in the repo of `target_id`."""

    model_config = ConfigDict(extra="forbid")

    target_id: str = Field(max_length=100)
    title: str = Field(max_length=300)
    body: str = Field(default="", max_length=20000)


class FlagSessionBody(BaseModel):
    """Flag a session itself."""

    model_config = ConfigDict(extra="forbid")

    session_id: str = Field(pattern=SESSION_ID_PATTERN)
    kind: FlagKind
    note: str = Field(default="", max_length=NOTE_MAX)
    title: str = Field(default="", max_length=300)
    github_issue: Optional[GithubIssueBody] = None
    issue_links: IssueLinks = Field(default_factory=list)


class NoteFlagBody(BaseModel):
    """Flag a note."""

    model_config = ConfigDict(extra="forbid")

    kind: FlagKind
    note: str = Field(default="", max_length=NOTE_MAX)
    issue_links: IssueLinks = Field(default_factory=list)


class HandoverPoint(BaseModel):
    """Where the work stopped: a message, a checkpoint or the Started row, exactly one."""

    model_config = ConfigDict(extra="forbid")

    message_index: Optional[int] = Field(default=None, ge=0)
    checkpoint_id: Optional[int] = Field(default=None, ge=1)
    started: Optional[Literal[True]] = None

    @model_validator(mode="after")
    def _one_point(self) -> "HandoverPoint":
        if sum(value is not None for value in (self.message_index, self.checkpoint_id, self.started)) != 1:
            raise ValueError("name exactly one point")
        return self


class LinkBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    session_id: str = Field(pattern=SESSION_ID_PATTERN)


class DismissBody(BaseModel):
    """The suggested session the user said no to."""

    model_config = ConfigDict(extra="forbid")

    session_id: str = Field(pattern=SESSION_ID_PATTERN)


class DoneBody(BaseModel):
    """The suggestion the page showed, to link while marking done."""

    model_config = ConfigDict(extra="forbid")

    link_session_id: Optional[str] = Field(default=None, pattern=SESSION_ID_PATTERN)


# The most handovers one request marks done.
DONE_ITEMS_MAX = 500


class DoneItem(BaseModel):
    """One handover to mark done, with the suggestion the page showed, when the user confirmed it."""

    model_config = ConfigDict(extra="forbid")

    id: int = Field(ge=1, le=2**63 - 1)
    link_session_id: Optional[str] = Field(default=None, pattern=SESSION_ID_PATTERN)


class DoneSetBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[DoneItem] = Field(min_length=1, max_length=DONE_ITEMS_MAX)


class ActionBody(BaseModel):
    """The action to undo or to put back."""

    model_config = ConfigDict(extra="forbid")

    action_id: str = Field(min_length=1, max_length=64)


class DraftBody(BaseModel):
    note: str = Field(max_length=20000)
    session_id: Optional[str] = Field(default=None, pattern=SESSION_ID_PATTERN)
    message_index: Optional[int] = Field(default=None, ge=0)
    checkpoint_id: Optional[int] = Field(default=None, ge=1)
    started: bool = False


class IssueTextBody(BaseModel):
    """Pasted issue links and numbers to add to a follow-up."""

    model_config = ConfigDict(extra="forbid")

    text: str = Field(max_length=TEXT_MAX)


class ReadIssuesBody(BaseModel):
    """Pasted text to read for a project, where there is no follow-up yet."""

    model_config = ConfigDict(extra="forbid")

    text: str = Field(max_length=TEXT_MAX)
    project: str = Field(default="", max_length=300)
    linked: IssueLinks = Field(default_factory=list)
