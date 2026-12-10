"""Projects: the list and deleting one with its transcripts."""

from __future__ import annotations

import logging
from pathlib import Path

from app import refresh
from app.core.log_context import log_event
from app.repositories import claude_projects, claude_transcripts
from app.services.errors import NotFound

logger = logging.getLogger(__name__)


def list_projects() -> list[claude_projects.ClaudeProject]:
    return claude_projects.load_projects()


def delete_project(path: str) -> int:
    """Delete a project the snapshot knows; returns how many transcript folders were removed."""
    # Only a path the snapshot already knows is acted on, matched exactly - the
    # delete below removes a directory tree, so it never runs on arbitrary input.
    if path not in {p.path for p in claude_projects.load_projects()}:
        raise NotFound("unknown project")
    with refresh.lock:
        claude_projects.delete_project(path)
        removed = claude_transcripts.delete_project_transcripts(path)
    # The folder's last name only: the full path holds the user's folders.
    log_event(
        logger, logging.INFO, "project.delete", "A project was deleted",
        folders=removed, name=Path(path).name, result="ok",
    )
    return removed
