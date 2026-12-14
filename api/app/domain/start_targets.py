"""Start targets: the folders a portal terminal may start in, and the root its guard hook enforces.

Pure decisions only. The service reads the disk and hands the facts in.
"""

from __future__ import annotations

import hashlib
import ntpath
from dataclasses import dataclass
from typing import Iterable, Literal, Optional, Sequence

from app.core.terminal_host import MODE_NEW
from app.core.worktrees import parse_worktree

TARGET_ID_LENGTH = 16

# The modes a browser may ask for. `continue` is resolved to the folder's latest session id and then
# resumed; the host only ever sees `new` or `resume` (see `core.terminal_host.START_MODES`).
MODE_CONTINUE = "continue"
REQUEST_MODES = (MODE_NEW, MODE_CONTINUE)


@dataclass(frozen=True)
class StartTarget:
    id: str
    path: str
    label: str
    kind: Literal["project", "worktree"]
    project_path: str
    guard_root: str


@dataclass(frozen=True)
class RepoGroup:
    """A repo folder and the listed projects that sit inside its worktree folders."""

    root: str
    listed: bool
    folded: tuple[str, ...] = ()


@dataclass(frozen=True)
class RepoFacts:
    """A `RepoGroup` plus what the disk showed: whether the root exists and its worktree folders."""

    group: RepoGroup
    exists: bool
    worktrees: tuple[str, ...] = ()


def normalize_path(path: str) -> str:
    """`path` with Windows separators and no `.` or `..` parts, keeping its case."""
    return ntpath.normpath(path)


def path_key(path: str) -> str:
    """The case-insensitive form two spellings of one Windows path share."""
    return ntpath.normcase(normalize_path(path))


def worktree_name(target: StartTarget, folders: Sequence[str]) -> Optional[str]:
    """The worktree a session started in `target` runs in: the name `parse_worktree` finds in its path,
    else the path's last part for a worktree target, else None (a project)."""
    found = parse_worktree(target.path, folders)
    if found is not None:
        return found.name
    if target.kind == "worktree":
        return ntpath.basename(normalize_path(target.path)) or None
    return None


def target_id(path: str) -> str:
    return hashlib.sha256(path_key(path).encode("utf-8")).hexdigest()[:TARGET_ID_LENGTH]


def group_projects(project_paths: Iterable[str], worktree_folders: Sequence[str]) -> list[RepoGroup]:
    """Fold each listed project that is itself a worktree under its parent repo, in first-seen order."""
    roots: dict[str, str] = {}
    listed: set[str] = set()
    folded: dict[str, list[str]] = {}
    for path in project_paths:
        worktree = parse_worktree(path, worktree_folders)
        root = worktree.repo_root if worktree else path
        key = path_key(root)
        roots.setdefault(key, normalize_path(root))
        if worktree:
            folded.setdefault(key, []).append(normalize_path(path))
        else:
            listed.add(key)
    return [RepoGroup(root, key in listed, tuple(folded.get(key, ()))) for key, root in roots.items()]


def build_targets(repos: Iterable[RepoFacts]) -> list[StartTarget]:
    """Each existing listed repo, then its worktrees; an unlisted parent offers only its listed worktrees."""
    targets: list[StartTarget] = []
    for repo in repos:
        if not repo.exists:
            continue
        root = repo.group.root
        if repo.group.listed:
            targets.append(_target(root, root, "project", ntpath.basename(root)))
        offered = _offered_worktrees(repo)
        for worktree in offered:
            targets.append(_target(worktree, root, "worktree", _worktree_label(root, worktree)))
    return targets


def _worktree_label(root: str, worktree: str) -> str:
    return f"{ntpath.basename(root)} / {ntpath.basename(worktree)}"


def find_target(targets: Iterable[StartTarget], target_id_: str) -> Optional[StartTarget]:
    return next((t for t in targets if t.id == target_id_), None)


def containing_target(targets: Iterable[StartTarget], folder: str) -> Optional[StartTarget]:
    """The most specific target whose folder is `folder` or holds it, or None. Case-insensitive, and a
    sibling that only shares a name prefix (`app` and `app2`) does not count."""
    key = path_key(folder)
    inside = [t for t in targets if key == path_key(t.path) or key.startswith(path_key(t.path).rstrip("\\") + "\\")]
    return max(inside, key=lambda t: len(path_key(t.path)), default=None)


def has_live_session(target: StartTarget, live_folders: Iterable[str]) -> bool:
    """Whether a live session runs in the target's own folder. Case and slash differences do not matter."""
    key = path_key(target.path)
    return any(path_key(folder) == key for folder in live_folders)


def worktree_target(worktree_path: str, root: str) -> StartTarget:
    """The target for a worktree of the repository at `root`."""
    return _target(normalize_path(worktree_path), root, "worktree", _worktree_label(root, worktree_path))


def _offered_worktrees(repo: RepoFacts) -> list[str]:
    if repo.group.listed:
        return [normalize_path(w) for w in repo.worktrees]
    wanted = {path_key(p) for p in repo.group.folded}
    return [normalize_path(w) for w in repo.worktrees if path_key(w) in wanted]


def _target(path: str, project_path: str, kind: Literal["project", "worktree"], label: str) -> StartTarget:
    return StartTarget(
        id=target_id(path), path=path, label=label, kind=kind, project_path=project_path, guard_root=project_path
    )
