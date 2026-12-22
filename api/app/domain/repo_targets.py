"""Repo targets: the listed projects and their worktrees, as the Write an issue repo picker offers them.

Pure decisions only. The service reads the disk and hands the facts in.
"""

from __future__ import annotations

import hashlib
import ntpath
from dataclasses import dataclass
from typing import Iterable, Literal, Optional, Sequence

from app.core.worktrees import parse_worktree

TARGET_ID_LENGTH = 16


@dataclass(frozen=True)
class RepoTarget:
    id: str
    path: str
    label: str
    kind: Literal["project", "worktree"]
    project_path: str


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


def build_targets(repos: Iterable[RepoFacts]) -> list[RepoTarget]:
    """Each existing listed repo, then its worktrees; an unlisted parent offers only its listed worktrees."""
    targets: list[RepoTarget] = []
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


def find_target(targets: Iterable[RepoTarget], target_id_: str) -> Optional[RepoTarget]:
    return next((t for t in targets if t.id == target_id_), None)


def _offered_worktrees(repo: RepoFacts) -> list[str]:
    if repo.group.listed:
        return [normalize_path(w) for w in repo.worktrees]
    wanted = {path_key(p) for p in repo.group.folded}
    return [normalize_path(w) for w in repo.worktrees if path_key(w) in wanted]


def _target(path: str, project_path: str, kind: Literal["project", "worktree"], label: str) -> RepoTarget:
    return RepoTarget(id=target_id(path), path=path, label=label, kind=kind, project_path=project_path)
