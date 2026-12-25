"""The files a new session reads and the prompts that point it at them: a handover's, and the note file of a
continued follow-up.

Shared by the handover writer, the log reads and Continue, so none imports another. Nothing here calls Claude.
"""

from __future__ import annotations

import logging
import os
import re
import uuid
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Optional

from app.core.linked_issue import PROVIDER_NAMES, IssueRef
from app.core.log_context import log_event
from app.domain import follow_up_trace
from app.repositories.db import paths
from app.services.errors import InvalidInput

logger = logging.getLogger(__name__)

MEMORY_INDEX = "MEMORY.md"
NO_FILE_REASON = "No handover file was saved"

# The scanner stores only the start of a session's first prompt (600 characters), and a pickup needs the
# follow-up's number to stand in that start. Without its list of linked issues a prompt stays within this, and
# quotes are cut to fit. The list is never cut: it goes before the number only while the whole still fits.
PROMPT_CHARS = 560
# The lengths tried for a quoted text, longest first.
_QUOTE_CHARS = (200, 100, 40)
_SESSION_TITLE_CHARS = 60
# The most bytes one character of a UTF-8 file takes, a Windows line end included.
_MAX_BYTES_PER_CHAR = 4
_FRONTMATTER = re.compile(r"\A---\n.*?\n---\n", re.DOTALL)


def memory_dir(cwd: str) -> Path:
    """Claude Code's project memory folder for sessions that run in `cwd`."""
    return paths.projects_dir() / paths.sanitize_project_path(cwd) / "memory"


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40] or "session"


def file_name(title: str, session_id: str, earlier: int) -> str:
    """The handover's file name. The first handover of a session keeps the plain name; each later one is
    numbered (`-2`, `-3`) so it never overwrites an earlier one."""
    suffix = "" if earlier <= 0 else f"-{earlier + 1}"
    return f"handover-{slug(title)}-{session_id[:8]}{suffix}.md"


def _is_handover_name(name: str) -> bool:
    """A bare `handover-*.md` name: no separator of either kind, no drive or stream colon, no `..`."""
    return (
        name.startswith("handover-") and name.endswith(".md") and ".." not in name
        and not any(char in "/\\:" or ord(char) < 32 for char in name)
    )


def read_session_file(project_folder: Path, name: str, max_chars: int) -> str:
    """The text of the handover file `name` directly inside the memory folder of `project_folder` (the folder of
    a session's transcript). InvalidInput, in words the session can repeat, for anything else: a path, a link
    that leads elsewhere, a missing, unreadable, non-UTF-8, empty or longer than `max_chars` file."""
    if not _is_handover_name(name):
        raise InvalidInput(
            "Give only the file's name, with no folder: it starts with handover- and ends with .md"
        )
    try:
        # The memory folder is not resolved, so a memory folder that is itself a link is refused too.
        folder = project_folder.resolve() / "memory"
        path = (folder / name).resolve(strict=True)
        if path.parent != folder or not _is_handover_name(path.name.lower()):
            raise InvalidInput(f"{name} leads outside the session's memory folder")
        if not path.is_file():
            raise InvalidInput(f"{name} is not a file")
        # No text within the limit takes more bytes than this, so a huge file is never read whole.
        cap = max_chars * _MAX_BYTES_PER_CHAR
        with path.open("rb") as handle:
            data = handle.read(cap + 1)
    except FileNotFoundError as err:
        raise InvalidInput(f"There is no file {name} in the session's memory folder") from err
    except OSError as err:
        raise InvalidInput(f"{name} could not be read") from err
    too_long = f"{name} is longer than {max_chars} characters"
    if len(data) > cap:
        raise InvalidInput(too_long)
    try:
        text = data.decode("utf-8-sig").replace("\r\n", "\n")
    except UnicodeDecodeError as err:
        raise InvalidInput(f"{name} is not UTF-8 text") from err
    if len(text) > max_chars:
        raise InvalidInput(too_long)
    return text


def without_frontmatter(text: str) -> str:
    """The body of a memory file, which is what a handover stores."""
    return _FRONTMATTER.sub("", text, count=1).strip()


def handover_path(cwd: str, handover: dict) -> Path:
    """Where the file of `handover` is, for a session that last worked in `cwd`. A file the session saved
    itself lies beside its transcript, which need not be the folder of `cwd`."""
    path = memory_dir(cwd) / handover["pointer"]
    if handover.get("source") == "session" and not path.is_file():
        return find_in_memory(handover["pointer"]) or path
    return path


def find_in_memory(name: str) -> Optional[Path]:
    """The memory file called `name` in whichever project holds it, for a session whose folder is no longer
    known. None when there is none, or `name` is not a plain file name."""
    root = paths.projects_dir()
    if not name or Path(name).name != name or not root.is_dir():
        return None
    return next((p for p in (d / "memory" / name for d in sorted(root.iterdir())) if p.is_file()), None)


def file_reference(path: Path, folder: str) -> str:
    """How a prompt names the file: by name alone for a session started in `folder` when that folder exists and
    its project memory holds the file, else by the full path."""
    if folder and Path(folder).is_dir() and memory_dir(folder) == path.parent:
        return path.name
    return str(path)


def _marker(follow_up_id: int) -> str:
    """What a pickup is found by."""
    return f"(Ledger follow-up FU-{follow_up_id})"


def issue_block(issues: tuple[IssueRef, ...]) -> str:
    """The list of linked issues, as a prompt and a note file carry it; "" when there is none. It holds no title,
    because other people write those."""
    if not issues:
        return ""
    lines = (f"- {PROVIDER_NAMES[ref.provider]} {ref.label}: {ref.url}" for ref in issues)
    return "\n".join(("Linked issues:", *lines))


def handover_prompt(reference: str, follow_up_id: Optional[int], issues: tuple[IssueRef, ...] = ()) -> str:
    closing = "Read that note first."
    if follow_up_id:
        closing = f"{closing} {_marker(follow_up_id)}"
    return "\n".join(filter(None, (f"Continue the work in {reference}.", closing, issue_block(issues))))


def resume_prompt(cwd: str, handover: dict, folder: str) -> tuple[Optional[str], str]:
    """`(text, reason)`: the prompt that continues from `handover`, or `(None, reason)` when the handover has no
    saved file. The file is in the project memory of `cwd`; the new session starts in `folder`. It names the
    follow-up when the handover has one and never carries the handover text."""
    pointer = handover.get("pointer") or ""
    if not pointer:
        return None, NO_FILE_REASON
    reference = file_reference(handover_path(cwd, handover), folder)
    return handover_prompt(reference, handover.get("follow_up_id")), ""


# ---- Continuing a Fix later or a Bookmark ----


@dataclass(frozen=True)
class Continued:
    """What the prompt of a Fix later or a Bookmark says."""

    follow_up_id: int
    kind: str
    title: str
    note: str = ""
    issues: tuple[IssueRef, ...] = ()
    point: str = ""  # "message" or "checkpoint"; "" for a follow-up flagged on a session or a note
    flagged_text: str = ""
    session_title: str = ""
    flagged_at: Optional[str] = None  # when the flagged point happened


def local_time(value: Optional[str], form: str) -> str:
    """An ISO time in this PC's local time as `form`; "" when there is none."""
    if not value:
        return ""
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone().strftime(form)
    except ValueError:
        return ""


def _quote(text: str, limit: int) -> str:
    """The first line of `text` that is not blank, cut to `limit` characters."""
    first = next((line.strip() for line in text.splitlines() if line.strip()), "")
    return first if len(first) <= limit else first[: limit - 1].rstrip() + "…"


def _inline(facts: Continued, limit: int) -> str:
    """The note and the flagged text themselves, for when no file holds them."""
    parts = []
    if facts.note:
        note = _quote(facts.note, limit)
        end = "" if note.endswith((".", "!", "?", "\u2026")) else "."
        parts.append(f"Note: {note}{end}")
    # A bookmarked point is quoted by the first line already.
    quoted_already = facts.kind == follow_up_trace.BOOKMARK and facts.point
    if facts.flagged_text and not quoted_already:
        parts.append(f'Flagged text: "{_quote(facts.flagged_text, limit)}".')
    return " ".join(parts)


def _parts(facts: Continued, reference: str, limit: int) -> tuple[str, str, str]:
    """`(first line, where the bookmarked point is from or "", last line)` of the prompt without its issues."""
    read = f"Read {reference} first." if reference else _inline(facts, limit)
    closing = " ".join(part for part in (read, _marker(facts.follow_up_id)) if part)
    if facts.kind == follow_up_trace.FIX_LATER:
        what = _quote(facts.note or facts.title, limit).rstrip(".")
        return f"Fix: {what}.", "", closing
    if facts.point:
        noun = "message" if facts.point == "message" else "checkpoint"
        where = _quote(facts.session_title, _SESSION_TITLE_CHARS)
        at = local_time(facts.flagged_at, "%H:%M")
        source = f"from {where}, {at}." if at else f"from {where}."
        return f'Look at the bookmarked {noun} "{_quote(facts.flagged_text, limit)}"', source, closing
    return f"Look at {_quote(facts.title, limit)}", "", closing


def continue_prompt(facts: Continued, reference: str) -> str:
    """The prompt of a Fix later or a Bookmark. `reference` names the note file; "" when none could be saved, and
    the note and flagged text then stand in its place. Quotes are cut until the prompt without its issues fits.
    The list of issues then stands before the last line, or after it when the whole would be too long."""
    for limit in _QUOTE_CHARS:
        first, source, closing = _parts(facts, reference, limit)
        plain = f"{first}\n{' '.join(filter(None, (source, closing)))}"
        if len(plain) <= PROMPT_CHARS:
            break
    block = issue_block(facts.issues)
    if not block:
        return plain
    listed = "\n".join(filter(None, (first, source, block, closing)))
    return listed if len(listed) <= PROMPT_CHARS else f"{plain}\n{block}"


def write_note_file(cwd: str, follow_up_id: int, title: str, body: str) -> Optional[Path]:
    """Save a follow-up's note file in the project memory of `cwd`, without listing it in the memory index. A
    later save of the same follow-up replaces the file under its first name. The file is swapped in whole, so a
    cut-short write leaves no half file. None when the folder cannot be written."""
    folder = memory_dir(cwd)
    temp = folder / f".followup-{uuid.uuid4().hex}.tmp"
    try:
        folder.mkdir(parents=True, exist_ok=True)
        earlier = sorted(folder.glob(f"followup-*-fu{follow_up_id}.md"))
        path = earlier[0] if earlier else folder / f"followup-{slug(title)}-fu{follow_up_id}.md"
        try:
            temp.write_text(body, encoding="utf-8")
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)
    except OSError as err:
        log_event(logger, logging.WARNING, "follow_up.note_file_failed", "A follow-up note file could not be saved",
                  follow_up=follow_up_id, error_type=type(err).__name__)
        return None
    return path
