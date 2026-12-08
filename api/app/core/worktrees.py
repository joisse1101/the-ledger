"""Worktrees: recognising one from a session's working directory."""

from __future__ import annotations

import re
from dataclasses import dataclass
from functools import lru_cache
from typing import Iterable, Optional

# Claude Code's own worktree folder, always recognised on top of the configured ones.
BUILT_IN_FOLDER = ".claude/worktrees"

_DRIVE_LETTER = re.compile(r"^[A-Za-z]:")


@dataclass(frozen=True)
class Worktree:
    repo_root: str
    name: str
    folder: str = BUILT_IN_FOLDER


@dataclass(frozen=True)
class WorktreeFolder:
    """One entry of the configured worktree-folder list."""

    path: str
    built_in: bool


@lru_cache(maxsize=32)
def _worktree_path(folders: tuple[str, ...]) -> re.Pattern[str]:
    # Longest first, so `wt/inner` wins over `wt`; the lazy repo group keeps the outermost repo.
    ordered = sorted({BUILT_IN_FOLDER, *folders}, key=len, reverse=True)
    alternation = "|".join(re.escape(folder) for folder in ordered)
    return re.compile(rf"^(?P<repo>.+?)/(?P<folder>{alternation})/(?P<name>[^/]+)(?:/|$)")


def parse_worktree(cwd: str, folders: Iterable[str] = ()) -> Optional[Worktree]:
    """The worktree `cwd` is inside, or None when it is not under `<repo>/<folder>/<name>`.

    `folders` are the user's normalised worktree folders; the built-in one always applies.
    """
    match = _worktree_path(tuple(folders)).match(cwd.replace("\\", "/"))
    if match is None:
        return None
    return Worktree(repo_root=match["repo"], name=match["name"], folder=match["folder"])


@dataclass(frozen=True)
class Placement:
    """Where a working directory sits: a worktree or a scratch run of `repo_root`."""

    kind: str  # "worktree" or "scratch"
    repo_root: str
    name: str
    folder: str


@lru_cache(maxsize=32)
def _placement_path(worktree_folders: tuple[str, ...], scratch_folders: tuple[str, ...]) -> re.Pattern[str]:
    # Same shape as `_worktree_path`, over both lists: the leftmost folder in the path wins.
    ordered = sorted({BUILT_IN_FOLDER, *worktree_folders, *scratch_folders}, key=len, reverse=True)
    alternation = "|".join(re.escape(folder) for folder in ordered)
    return re.compile(rf"^(?P<repo>.+?)/(?P<folder>{alternation})/(?P<name>[^/]+)(?:/|$)")


def parse_placement(
    cwd: str, worktree_folders: Iterable[str] = (), scratch_folders: Iterable[str] = ()
) -> Optional[Placement]:
    """The worktree or scratch run `cwd` is inside, or None when it is neither.

    The folder closest to the repo root decides the kind. The built-in worktree folder always applies.
    """
    worktrees = tuple(worktree_folders)
    scratch = tuple(scratch_folders)
    match = _placement_path(worktrees, scratch).match(cwd.replace("\\", "/"))
    if match is None:
        return None
    folder = match["folder"]
    kind = "scratch" if folder in scratch and folder not in worktrees and folder != BUILT_IN_FOLDER else "worktree"
    return Placement(kind=kind, repo_root=match["repo"], name=match["name"], folder=folder)


def normalize_folder(raw: str) -> str:
    """`raw` as a stored worktree folder (`/`-separated, no outer slashes); ValueError says why not."""
    if _DRIVE_LETTER.match(raw.strip()) or raw.strip().startswith(("/", "\\")):
        raise ValueError("Must be a path inside the repo, not an absolute path.")
    folder = raw.strip().replace("\\", "/").strip("/")
    if not folder:
        raise ValueError("Enter a folder path.")
    segments = folder.split("/")
    if any(segment in ("", ".", "..") for segment in segments):
        raise ValueError("Must be a path inside the repo, with no '.' or '..' parts.")
    return folder
