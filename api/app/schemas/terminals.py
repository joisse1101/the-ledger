"""Request bodies and JSON shapes for the terminal routes."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field

from app.core.terminal_host import DEFAULT_COLS, DEFAULT_ROWS
from app.domain.start_targets import StartTarget

MAX_DIMENSION = 1000


class StartBody(BaseModel):
    """A start names a target the server offered and nothing else: a `path` or `cwd` field is refused."""

    model_config = ConfigDict(extra="forbid")

    target_id: str
    cols: int = Field(DEFAULT_COLS, ge=1, le=MAX_DIMENSION)
    rows: int = Field(DEFAULT_ROWS, ge=1, le=MAX_DIMENSION)


def target_json(target: StartTarget) -> dict:
    return {"id": target.id, "label": target.label, "kind": target.kind, "path": target.path,
            "project_path": target.project_path}


def ticket_json(ticket: str, expires_at: float) -> dict:
    return {"ticket": ticket, "expires_at": expires_at}
