"""A request to create a worktree: the name and type the user typed, checked and turned into the
folder and branch the server will create. Pure; the service runs git."""

from __future__ import annotations

import re
from dataclasses import dataclass

# The folder every created worktree goes in, as in the user's own `.trees/<name>` convention.
WORKTREE_FOLDER = ".trees"
MAX_NAME_LENGTH = 60
MAX_TYPE_LENGTH = 20

_NAME = re.compile(r"[A-Za-z0-9_-]+")
# A type starts the branch name, so a leading `-` would read as a git option.
_TYPE = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_-]*")


@dataclass(frozen=True)
class NewWorktree:
    name: str
    type: str

    @property
    def branch(self) -> str:
        return f"{self.type}/{self.name}"


def validate(request: NewWorktree) -> None:
    """Raise ValueError saying what is wrong with the name or type."""
    if not _NAME.fullmatch(request.name) or len(request.name) > MAX_NAME_LENGTH:
        raise ValueError(
            f"The worktree name must be 1 to {MAX_NAME_LENGTH} letters, digits, '-' or '_' (no dots, spaces or slashes)."
        )
    if not _TYPE.fullmatch(request.type) or len(request.type) > MAX_TYPE_LENGTH:
        raise ValueError(
            f"The worktree type must be 1 to {MAX_TYPE_LENGTH} letters, digits, '-' or '_', and not start with '-'."
        )
