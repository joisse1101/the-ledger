"""Reads what changed in a session's folder with git. Every call is an argument list with a short timeout,
never a shell string, and goes through `_git`, which switches off what a repository can use to run code
or change the output: the folder is a repository the server reads for a remote device, so its config and
attributes are untrusted. Any failure gives `None`, never an error."""

from __future__ import annotations

import logging
import os
import re
import stat
import subprocess
from dataclasses import dataclass
from enum import Enum
from pathlib import Path
from typing import Callable, Optional

from app.core.log_context import log_event
from app.core.terminal_host import checked_base_commit
from app.infra.no_window import NO_WINDOW

logger = logging.getLogger(__name__)

GIT_CHANGES_TIMEOUT_SECONDS = 5
MAX_CHANGED_FILES = 200
MAX_DIFF_LINES = 2000
MAX_DIFF_BYTES = 256 * 1024
# How much of a file is looked at to decide it is binary (a NUL byte), as git does.
BINARY_SNIFF_BYTES = 8 * 1024

KIND_CONTEXT = "context"
KIND_ADDED = "added"
KIND_REMOVED = "removed"

# git's empty tree: reading attributes from it ignores the repository's `.gitattributes` (custom diff drivers).
EMPTY_TREE = "4b825dc642cb6eb9a414a2c4b2c8d17dcb7d5c11"

# Variables from the parent that could point git at another repository or program.
_DROPPED_ENV = frozenset({
    "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_COMMON_DIR", "GIT_EXTERNAL_DIFF", "GIT_ATTR_SOURCE",
})


def _git(
    folder: str, args: list[str], run: Callable[..., subprocess.CompletedProcess] = subprocess.run
) -> Optional[bytes]:
    """The stdout of `git <args>` run in `folder`, or `None` when git cannot run, fails or times out.

    The folder's config and attributes are not trusted: no pager, no fsmonitor, no hooks, no external diff,
    no attributes from the work tree, literal paths, no optional locks and no prompts. Output is bytes so
    the caller can decode it as UTF-8 and parse `-z` records."""
    # Accepted limits: `$GIT_DIR/info/attributes` and `.git/config` filters (`filter.<n>.clean`) are not
    # neutralised, since planting them needs write access to `.git`, which already equals code execution
    # (hooks). A path that is not UTF-8 is shown with replacement characters and then is not found (listed,
    # but its diff answers not listed). Git output is buffered under the timeout; only the final result is capped.
    command = [
        "git", "--no-pager", "-C", folder,
        "-c", "core.fsmonitor=false", "-c", f"core.hooksPath={os.devnull}", "-c", "diff.external=",
        "-c", f"core.attributesFile={os.devnull}",
        f"--attr-source={EMPTY_TREE}", "--literal-pathspecs", *args,
    ]
    env = {
        k: v for k, v in os.environ.items()
        if k not in _DROPPED_ENV and not k.startswith("GIT_CONFIG_")
    }
    env.update({
        "GIT_OPTIONAL_LOCKS": "0", "GIT_TERMINAL_PROMPT": "0", "GIT_PAGER": "cat",
        "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull, "GIT_ATTR_NOSYSTEM": "1",
    })
    try:
        result = run(
            command, capture_output=True, text=False, timeout=GIT_CHANGES_TIMEOUT_SECONDS, env=env,
            creationflags=NO_WINDOW,
        )
    except subprocess.TimeoutExpired:
        # The folder's last name only: its full path holds the user's folders.
        log_event(
            logger, logging.WARNING, "git_changes.timeout", "git took too long",
            name=Path(folder).name, timeout_seconds=GIT_CHANGES_TIMEOUT_SECONDS,
        )
        return None
    except OSError as err:
        log_event(
            logger, logging.WARNING, "git_changes.git_failed", "git could not be run",
            name=Path(folder).name, error_type=type(err).__name__,
        )
        return None
    if result.returncode != 0:
        return None
    return result.stdout or b""


def rev_parse_head(
    folder: str, run: Callable[..., subprocess.CompletedProcess] = subprocess.run
) -> Optional[str]:
    """The commit HEAD names in the git work tree at `folder` (a full hex hash), or `None` when it is not a
    work tree, has no commit yet, git fails, or git takes longer than `GIT_CHANGES_TIMEOUT_SECONDS`."""
    output = _git(folder, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], run)
    if output is None:
        return None
    return checked_base_commit(output.decode("utf-8", errors="replace").strip())


def is_work_tree(folder: str, run: Callable[..., subprocess.CompletedProcess] = subprocess.run) -> bool:
    """Whether `folder` is inside a git work tree (a repository with no commit yet counts). False when git
    cannot run, fails or times out."""
    output = _git(folder, ["rev-parse", "--is-inside-work-tree"], run)
    return output is not None and output.strip() == b"true"


# A diff never runs a program from the folder's config (external diff, textconv) and never follows renames.
# Line endings are ignored: `_git` drops the user's `core.autocrlf` and the repository's `eol` attributes, and
# without them a one-line edit in a CRLF work tree would show every line as changed.
_DIFF_FLAGS = ["--no-ext-diff", "--no-textconv", "--no-renames", "--ignore-cr-at-eol"]
_HUNK_HEADER = re.compile(rb"^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@")

_REGULAR = "regular"
_SYMLINK = "symlink"
_OTHER = "other"
_MISSING = "missing"


@dataclass(frozen=True)
class ChangedFile:
    """One changed file. `path` is relative to the folder with `/` separators. `added` and `deleted` are
    `None` for a binary file (and for a symlink or anything that is not a regular file)."""

    path: str
    added: Optional[int]
    deleted: Optional[int]
    binary: bool
    committed: bool


@dataclass(frozen=True)
class ChangedFiles:
    """At most `MAX_CHANGED_FILES` files; `truncated` is true when there were more."""

    files: tuple[ChangedFile, ...]
    truncated: bool


class DiffOutcome(str, Enum):
    OK = "ok"
    NOT_LISTED = "not_listed"  # the path is not in the current changed-file list (the route answers 404)
    FAILED = "failed"  # git failed, timed out, or the base is not a commit hash (reason `git_failed`)


@dataclass(frozen=True)
class DiffLine:
    kind: str  # KIND_CONTEXT, KIND_ADDED or KIND_REMOVED
    old_no: Optional[int]  # None for an added line
    new_no: Optional[int]  # None for a removed line
    text: str


@dataclass(frozen=True)
class FileDiff:
    """The diff of one file. `hunks` is empty when `outcome` is not OK or the file is binary. `truncated` is
    true when `MAX_DIFF_LINES` or `MAX_DIFF_BYTES` cut the lines short."""

    outcome: DiffOutcome
    binary: bool = False
    hunks: tuple[tuple[DiffLine, ...], ...] = ()
    truncated: bool = False


@dataclass(frozen=True)
class _Listing:
    files: tuple[ChangedFile, ...]
    truncated: bool
    untracked: frozenset[str]


def _records(output: bytes) -> list[str]:
    """The `-z` records of git output as text."""
    return [part.decode("utf-8", errors="replace") for part in output.split(b"\0") if part]


def _worktree_kind(full: Path) -> str:
    """What `full` is in the work tree, looked at without following a link."""
    try:
        mode = os.lstat(full).st_mode
    except OSError:
        return _MISSING
    if stat.S_ISLNK(mode):
        return _SYMLINK
    return _REGULAR if stat.S_ISREG(mode) else _OTHER


def _read_prefix(full: Path, limit: int) -> bytes:
    """At most `limit` bytes of a regular file, refusing a link where the platform can. The opened handle is
    checked again, so a file swapped for a pipe, device or reparse point after the first look is not read:
    that raises `OSError`, which the callers treat as binary."""
    flags = (
        os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0)
    )
    fd = os.open(full, flags)
    try:
        info = os.fstat(fd)
        reparse = (getattr(info, "st_file_attributes", 0) or 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0)
        if not stat.S_ISREG(info.st_mode) or reparse:
            raise OSError("not a plain regular file")
    except OSError:
        os.close(fd)
        raise
    with os.fdopen(fd, "rb") as handle:
        return handle.read(limit)


def _looks_binary(data: bytes) -> bool:
    return b"\0" in data[:BINARY_SNIFF_BYTES]


def _count_lines(data: bytes) -> int:
    return data.count(b"\n") + (1 if data and not data.endswith(b"\n") else 0)


def _untracked_entry(folder: str, path: str, committed: bool) -> ChangedFile:
    """An untracked file counts all its lines as added. Only a regular file is opened, and only its first
    `MAX_DIFF_BYTES` bytes are counted. A link, a folder, a nested repository or an unreadable file is binary."""
    binary = ChangedFile(path, None, None, True, committed)
    full = Path(folder) / path
    if _worktree_kind(full) != _REGULAR:
        return binary
    try:
        data = _read_prefix(full, MAX_DIFF_BYTES + 1)
    except OSError:
        return binary
    if _looks_binary(data):
        return binary
    return ChangedFile(path, _count_lines(data[:MAX_DIFF_BYTES]), 0, False, committed)


def _tracked_entry(folder: str, path: str, added: str, deleted: str, committed: bool) -> ChangedFile:
    # A tracked file replaced by a link shows only the link text in git's diff: it is never the target's content.
    if _worktree_kind(Path(folder) / path) == _SYMLINK or added == "-" or deleted == "-":
        return ChangedFile(path, None, None, True, committed)
    return ChangedFile(path, int(added), int(deleted), False, committed)


def _collect(folder: str, base: str, run: Callable[..., subprocess.CompletedProcess]) -> Optional[_Listing]:
    commit = checked_base_commit(base)
    if commit is None:
        return None
    numstat = _git(folder, ["diff", "--numstat", "-z", *_DIFF_FLAGS, commit, "--"], run)
    if numstat is None:
        return None
    committed_output = _git(folder, ["diff", "--name-only", "-z", *_DIFF_FLAGS, commit, "HEAD", "--"], run)
    if committed_output is None:
        return None
    others = _git(folder, ["ls-files", "--others", "--exclude-standard", "-z"], run)
    if others is None:
        return None
    committed = set(_records(committed_output))
    tracked: list[tuple[str, str, str]] = []
    for record in _records(numstat):
        parts = record.split("\t", 2)
        if len(parts) == 3:
            tracked.append((parts[2], parts[0], parts[1]))
    seen = {path for path, _, _ in tracked}
    untracked = [path for path in _records(others) if path not in seen]
    truncated = len(tracked) + len(untracked) > MAX_CHANGED_FILES
    tracked = tracked[:MAX_CHANGED_FILES]
    untracked = untracked[: MAX_CHANGED_FILES - len(tracked)]
    files = [_tracked_entry(folder, p, a, d, p in committed) for p, a, d in tracked]
    files += [_untracked_entry(folder, p, p in committed) for p in untracked]
    return _Listing(tuple(files), truncated, frozenset(untracked))


def changed_files(
    folder: str, base: str, run: Callable[..., subprocess.CompletedProcess] = subprocess.run
) -> Optional[ChangedFiles]:
    """The files that differ between the commit `base` and the work tree of `folder`: staged, unstaged and
    untracked (an untracked file counts all its lines as added). A file is `committed` when it also differs
    between `base` and the current HEAD. Renames are not followed. The list is capped at `MAX_CHANGED_FILES`.

    Gives `None` when git failed: not a repository, no HEAD, a timeout, or `base` is not a full commit hash."""
    listing = _collect(folder, base, run)
    if listing is None:
        return None
    return ChangedFiles(listing.files, listing.truncated)


class _Hunks:
    """Collects diff lines into hunks and stops at `MAX_DIFF_LINES` lines or `MAX_DIFF_BYTES` of text."""

    def __init__(self) -> None:
        self._hunks: list[list[DiffLine]] = []
        self._lines = 0
        self._bytes = 0
        self.truncated = False

    def start(self) -> None:
        self._hunks.append([])

    def add(self, line: DiffLine) -> bool:
        size = len(line.text.encode("utf-8"))
        if self._lines >= MAX_DIFF_LINES or self._bytes + size > MAX_DIFF_BYTES:
            self.truncated = True
            return False
        self._hunks[-1].append(line)
        self._lines += 1
        self._bytes += size
        return True

    def result(self) -> tuple[tuple[DiffLine, ...], ...]:
        return tuple(tuple(hunk) for hunk in self._hunks if hunk)


def _parse_diff(output: bytes) -> tuple[Optional[_Hunks], bool]:
    """The hunks of `git diff -U3` output and whether git said the file is binary."""
    hunks = _Hunks()
    in_hunk = False
    old_no = new_no = 0
    for raw in output.split(b"\n"):
        header = _HUNK_HEADER.match(raw)
        if header:
            hunks.start()
            in_hunk = True
            old_no, new_no = int(header.group(1)), int(header.group(2))
            continue
        if raw.startswith(b"Binary files ") or raw.startswith(b"GIT binary patch"):
            return None, True
        if raw.startswith(b"diff --git "):
            # A tracked file replaced by a link gives two blocks for one path.
            in_hunk = False
        if not in_hunk or not raw or raw[:1] not in b" +-":
            continue
        text = raw[1:].removesuffix(b"\r").decode("utf-8", errors="replace")
        marker = raw[:1]
        if marker == b"+":
            line = DiffLine(KIND_ADDED, None, new_no, text)
        elif marker == b"-":
            line = DiffLine(KIND_REMOVED, old_no, None, text)
        else:
            line = DiffLine(KIND_CONTEXT, old_no, new_no, text)
        if not hunks.add(line):
            break
        if marker != b"+":
            old_no += 1
        if marker != b"-":
            new_no += 1
    return hunks, False


def _untracked_diff(folder: str, path: str) -> FileDiff:
    """The whole file as one hunk of added lines, read in capped, binary-safe mode. Never follows a link."""
    full = Path(folder) / path
    if _worktree_kind(full) != _REGULAR:
        return FileDiff(DiffOutcome.OK, binary=True)
    try:
        data = _read_prefix(full, MAX_DIFF_BYTES + 1)
    except OSError:
        return FileDiff(DiffOutcome.OK, binary=True)
    if _looks_binary(data):
        return FileDiff(DiffOutcome.OK, binary=True)
    cut = len(data) > MAX_DIFF_BYTES
    text = data[:MAX_DIFF_BYTES].decode("utf-8", errors="replace")
    lines = text.split("\n")
    if text.endswith("\n"):
        lines.pop()
    hunks = _Hunks()
    hunks.start()
    for number, content in enumerate(lines, start=1):
        if not hunks.add(DiffLine(KIND_ADDED, None, number, content.removesuffix("\r"))):
            break
    return FileDiff(DiffOutcome.OK, hunks=hunks.result(), truncated=cut or hunks.truncated)


def file_diff(
    folder: str, base: str, path: str, run: Callable[..., subprocess.CompletedProcess] = subprocess.run
) -> FileDiff:
    """The diff of one file from the commit `base` to the work tree, as hunks of lines with their numbers.

    `path` must equal an entry of `changed_files(folder, base)`: otherwise the outcome is NOT_LISTED and git
    never sees the path. FAILED means git failed or `base` is not a full commit hash. A binary file, a link
    or anything that is not a regular file gives `binary=True` and no lines; a link is never followed. An
    untracked file is one hunk of added lines. Lines stop at `MAX_DIFF_LINES` or `MAX_DIFF_BYTES`
    (`truncated`)."""
    if not isinstance(path, str) or not path or "\0" in path:
        return FileDiff(DiffOutcome.NOT_LISTED)
    listing = _collect(folder, base, run)
    if listing is None:
        return FileDiff(DiffOutcome.FAILED)
    entry = next((file for file in listing.files if file.path == path), None)
    if entry is None:
        return FileDiff(DiffOutcome.NOT_LISTED)
    if entry.binary:
        return FileDiff(DiffOutcome.OK, binary=True)
    if path in listing.untracked:
        return _untracked_diff(folder, path)
    output = _git(folder, ["diff", "-U3", *_DIFF_FLAGS, str(checked_base_commit(base)), "--", path], run)
    if output is None:
        return FileDiff(DiffOutcome.FAILED)
    hunks, binary = _parse_diff(output)
    if binary or hunks is None:
        return FileDiff(DiffOutcome.OK, binary=True)
    return FileDiff(DiffOutcome.OK, hunks=hunks.result(), truncated=hunks.truncated)
