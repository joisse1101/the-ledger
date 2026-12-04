"""Request body and JSON shapes for the MCP key routes."""

from __future__ import annotations

from typing import Optional

from pydantic import BaseModel

from app.domain.mcp_keys import KeyInfo


class CreateKeyBody(BaseModel):
    name: str


def key_json(info: KeyInfo, value: Optional[str] = None) -> dict:
    """A key's list entry. Only the create response passes `value`; nothing else ever holds it."""
    body = {"id": info.id, "name": info.name, "created_at": info.created_at, "last_used": info.last_used}
    if value is not None:
        body["key"] = value
    return body
