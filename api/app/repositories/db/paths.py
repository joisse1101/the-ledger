"""Where the snapshot, the history store and Claude Code's own data live on disk."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Iterable, Optional

from app.core import data_dir
from app.core.worktrees import BUILT_IN_FOLDER, parse_placement
from app.repositories import settings_store


def db_path() -> Path:
    return data_dir.ledger_dir() / "ledger.db"


def history_db_path() -> Path:
    return data_dir.history_dir() / "history.db"


def session_links_path() -> Path:
    """The file the lineage hook appends parent-to-child session links to."""
    return data_dir.history_dir() / "session-links.jsonl"


def config_path() -> Path:
    return Path.home() / ".claude.json"


def claude_dir() -> Path:
    """Claude Code's own folder."""
    return Path.home() / ".claude"


def projects_dir() -> Path:
    return claude_dir() / "projects"


_NOT_ASCII_ALNUM = re.compile(r"[^A-Za-z0-9]")


def sanitize_project_path(path: str) -> str:
    """Project dir path -> its ~/.claude/projects/ folder name.

    - Every character other than an ASCII letter or digit becomes a dash, as Claude Code does, e.g.
      "C:/Users/x/Repos/the-log" -> "C--Users-x-Repos-the-log" and "café" -> "caf-".
    """
    return _NOT_ASCII_ALNUM.sub("-", path)


def repo_folder_of_worktree(folder: str, worktree: str, folders: Iterable[str]) -> Optional[str]:
    """The repo's ~/.claude/projects/ folder name, when `folder` is that of its worktree `worktree`.

    A worktree transcript's folder is the repo's folder plus the sanitized `/<worktree folder>/<name>`,
    so the repo's folder is what is left after stripping it. The longest worktree folder is tried first.
    """
    for candidate in sorted({BUILT_IN_FOLDER, *folders}, key=len, reverse=True):
        suffix = sanitize_project_path(f"/{candidate}/{worktree}")
        if folder.endswith(suffix) and folder != suffix:
            return folder.removesuffix(suffix)
    return None


def repo_folder_of_scratch(folder: str, scratch: str, scratch_folders: Iterable[str]) -> Optional[str]:
    """The repo's ~/.claude/projects/ folder name, when `folder` is that of a session in its scratch run.

    A scratch session's folder is the repo's folder plus the sanitized `/<scratch folder>/<name>`, and
    may go deeper (the session started in a subfolder of the run). So the first occurrence of that
    segment that ends the name or is followed by a dash marks where the repo's folder ends.
    """
    best: Optional[int] = None
    for candidate in set(scratch_folders):
        segment = sanitize_project_path(f"/{candidate}/{scratch}")
        start = folder.find(segment, 1)
        while start != -1:
            end = start + len(segment)
            if end == len(folder) or folder[end] == "-":
                if best is None or start < best:
                    best = start
                break
            start = folder.find(segment, start + 1)
    return folder[:best] if best else None


def project_folder(transcript_path: Path, cwd: str, worktree: str, scratch: str = "") -> str:
    """The ~/.claude/projects/ folder name of the project a transcript belongs to.

    That is the transcript's own folder, except for a worktree or scratch session, which belongs to
    the repo it was split from (see `repo_folder_of_worktree` and `repo_folder_of_scratch`). `cwd` is
    only the fallback: it is the last directory seen, which a `cd` may have moved out of the run.
    """
    folder = transcript_path.parent.name
    if not worktree and not scratch:
        return folder
    worktree_folders = settings_store.load_worktree_folders()
    scratch_folders = settings_store.load_scratch_folders()
    if worktree:
        repo_folder = repo_folder_of_worktree(folder, worktree, worktree_folders)
    else:
        repo_folder = repo_folder_of_scratch(folder, scratch, scratch_folders)
    if repo_folder is not None:
        return repo_folder
    parsed = parse_placement(cwd, worktree_folders, scratch_folders)
    return sanitize_project_path(parsed.repo_root) if parsed else folder


def started_in_folder(transcript_path: Path, cwd: str) -> str:
    """The folder the session was started in, as a path; "" when it cannot be told.

    `project_folder` gives a lossy folder *name*, and `cwd` is the last directory seen, which a `cd`
    may have moved below the start. Claude Code files a transcript under the sanitized start folder,
    and a `cd` goes into a subfolder, so the start folder is the `cwd` or the first of its parents
    whose sanitized form is the transcript's own folder name. That also holds for a worktree or
    scratch session, which Claude Code files under its own folder rather than the repo's. A session
    that `cd`ed out of its start folder has no such parent, so it gets "".
    """
    if not cwd:
        return ""
    name = transcript_path.parent.name
    here = Path(cwd)
    for candidate in (here, *here.parents):
        if sanitize_project_path(str(candidate)) == name:
            return str(candidate)
    return ""
