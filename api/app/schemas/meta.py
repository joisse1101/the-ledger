"""Response shapes for `/api/meta`."""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel


class InstanceInfo(BaseModel):
    """Which copy answered: its role, and the version and commit its manifest records (null for dev)."""

    role: Literal["stable", "dev"]
    version: Optional[str]
    commit: Optional[str]
