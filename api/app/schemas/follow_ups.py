"""Request bodies of the follow-up routes."""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.common import SESSION_ID_PATTERN

# The kinds the user can flag with. A handover's follow-up comes only from a handover.
FlagKind = Literal["fix-later", "bookmark"]


class FlagSessionBody(BaseModel):
    """Flag a session itself."""

    model_config = ConfigDict(extra="forbid")

    session_id: str = Field(pattern=SESSION_ID_PATTERN)
    kind: FlagKind
    note: str = Field(default="", max_length=2000)
    title: str = Field(default="", max_length=300)


class LinkBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    session_id: str = Field(pattern=SESSION_ID_PATTERN)


class ActionBody(BaseModel):
    """The action to undo or to put back."""

    model_config = ConfigDict(extra="forbid")

    action_id: str = Field(min_length=1, max_length=64)


class GithubIssueBody(BaseModel):
    """The GitHub issue to create, in the repo of `target_id`."""

    model_config = ConfigDict(extra="forbid")

    target_id: str = Field(max_length=100)
    title: str = Field(max_length=300)
    body: str = Field(default="", max_length=20000)


class DraftBody(BaseModel):
    note: str = Field(max_length=20000)
    session_id: Optional[str] = Field(default=None, pattern=SESSION_ID_PATTERN)
    message_index: Optional[int] = Field(default=None, ge=0)
