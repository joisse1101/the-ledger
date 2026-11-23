"""Start targets for portal terminals: listed projects and their worktrees, resolved from the disk."""

from __future__ import annotations

from pathlib import Path
from typing import Optional

from app.domain import start_targets
from app.domain.start_targets import RepoFacts, RepoGroup, StartTarget
from app.services import project_service, settings_service


def list_targets() -> list[StartTarget]:
    """The targets on offer right now; recomputed on every call so a removed project drops out."""
    folders = [folder.path for folder in settings_service.get_worktree_folders()]
    paths = [project.path for project in project_service.list_projects()]
    groups = start_targets.group_projects(paths, folders)
    return start_targets.build_targets(_facts(group, folders) for group in groups)


def resolve_target(target_id: str) -> Optional[StartTarget]:
    """The offered target with this id, or None for a stale or made-up one."""
    return start_targets.find_target(list_targets(), target_id)


def _facts(group: RepoGroup, folders: list[str]) -> RepoFacts:
    root = Path(group.root)
    if not root.is_dir():
        return RepoFacts(group, exists=False)
    return RepoFacts(group, exists=True, worktrees=tuple(_worktrees_in(root, folders)))


def _worktrees_in(root: Path, folders: list[str]) -> list[str]:
    """Direct children of each worktree folder that hold a `.git` file (git's marker for a worktree)."""
    found: list[str] = []
    for folder in folders:
        base = root / folder
        if not base.is_dir():
            continue
        found.extend(str(child) for child in sorted(base.iterdir()) if (child / ".git").is_file())
    return found
