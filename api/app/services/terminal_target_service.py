"""Start targets for portal terminals: listed projects and their worktrees, resolved from the disk."""

from __future__ import annotations

import logging
import ntpath
from pathlib import Path
from typing import Optional

from app.core.log_context import log_event
from app.domain import new_worktree, start_targets
from app.domain.new_worktree import NewWorktree
from app.domain.start_targets import RepoFacts, RepoGroup, StartTarget
from app.infra.git_worktree import GitWorktreeError, GitWorktrees
from app.services import project_service, settings_service
from app.services.errors import (
    REASON_WORKTREE_EXISTS,
    Conflict,
    InvalidInput,
    NotFound,
    OperationFailed,
    with_reason,
)

logger = logging.getLogger(__name__)

git_worktrees = GitWorktrees()


def list_targets() -> list[StartTarget]:
    """The targets on offer right now; recomputed on every call so a removed project drops out."""
    folders = [folder.path for folder in settings_service.get_worktree_folders()]
    paths = [project.path for project in project_service.list_projects()]
    groups = start_targets.group_projects(paths, folders)
    return start_targets.build_targets(_facts(group, folders) for group in groups)


def is_in_known_project(folder: str) -> bool:
    """Whether `folder` is, or sits inside, a known project's repository root, even a root that is gone
    from the disk (`list_targets` leaves those out). Compared by path text only."""
    folders = [f.path for f in settings_service.get_worktree_folders()]
    paths = [project.path for project in project_service.list_projects()]
    roots = [group.root for group in start_targets.group_projects(paths, folders)]
    key = start_targets.path_key(folder)
    return any(key == path_key or key.startswith(path_key.rstrip(ntpath.sep) + ntpath.sep)
               for path_key in map(start_targets.path_key, roots))


def resolve_target(target_id: str) -> Optional[StartTarget]:
    """The offered target with this id, or None for a stale or made-up one."""
    return start_targets.find_target(list_targets(), target_id)


def create_worktree(target_id: str, request: NewWorktree) -> StartTarget:
    """Create `.trees/<name>` on a new branch `<type>/<name>` in the repository of the offered project
    `target_id`, and return it as a start target (guarded by that repository's root).

    The folder and branch come from the validated name and type, never from a path the client sent. The
    repository root is the project's group root, so a project entry that is itself a worktree creates
    under its parent repository."""
    try:
        new_worktree.validate(request)
    except ValueError as err:
        raise InvalidInput(str(err)) from err
    project = resolve_target(target_id)
    if project is None:
        raise NotFound("no such start target")
    folders = {folder.path for folder in settings_service.get_worktree_folders()}
    if new_worktree.WORKTREE_FOLDER not in folders:
        raise InvalidInput(f"'{new_worktree.WORKTREE_FOLDER}' is not a recognized worktree folder; add it in settings")
    root = project.project_path
    path = ntpath.join(root, new_worktree.WORKTREE_FOLDER, request.name)
    if Path(path).exists():
        raise with_reason(Conflict(f"the folder {path} already exists"), REASON_WORKTREE_EXISTS)
    _add_worktree(root, path, request.branch)
    log_event(
        logger, logging.INFO, "terminal.create_worktree", "A worktree was created for a terminal session",
        name=Path(root).name, branch=request.branch,
    )
    return start_targets.worktree_target(path, root)


def _add_worktree(root: str, path: str, branch: str) -> None:
    try:
        if git_worktrees.branch_exists(root, branch):
            raise with_reason(Conflict(f"the branch {branch} already exists"), REASON_WORKTREE_EXISTS)
        git_worktrees.add(root, path, branch)
    except GitWorktreeError as err:
        raise OperationFailed(f"git could not create the worktree: {err}") from err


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
