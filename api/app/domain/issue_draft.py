"""The prompt and the tracker-issue draft made from a flag: the note and the session it was found in.

Pure and deterministic: no model is called. The dialog shows both drafts and the user may edit them."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Optional

MAX_TITLE = 80
MAX_WHY = 300
PROMPT_CLOSING = "Find the cause, fix it with the smallest change, and run the relevant tests. Do not publish anything."


@dataclass(frozen=True)
class FlagContext:
    """What the flag knows about the session it was found in."""

    title: str = ""
    project: str = ""
    branch: str = ""
    why: str = ""
    message_role: str = ""  # set when the flag is on one message
    message_at: Optional[datetime] = None
    message_excerpt: str = ""


@dataclass(frozen=True)
class IssueDraft:
    title: str
    prompt: str
    issue_body: str


def title_from_note(note: str) -> str:
    """The note's first line (up to its first full stop), cut to a short title."""
    first = note.strip().splitlines()[0] if note.strip() else ""
    sentence = first.split(". ")[0].rstrip(".").strip()
    if len(sentence) > MAX_TITLE:
        sentence = sentence[: MAX_TITLE - 1].rstrip() + "…"
    return sentence


def _where(context: FlagContext) -> str:
    place = ", ".join(part for part in (context.project, context.branch) if part)
    return f'"{context.title}"' + (f" ({place})" if place else "")


def _when(found_at: datetime) -> str:
    return f"{found_at:%a} {found_at.day} {found_at:%b} at {found_at:%H:%M}"


def _message_line(context: FlagContext) -> str:
    when = f" at {_when(context.message_at)}" if context.message_at else ""
    return f'{context.message_role.capitalize()} message{when}: "{context.message_excerpt}"'


def build(note: str, context: Optional[FlagContext], found_at: datetime) -> IssueDraft:
    """The drafts for `note`. Without a session (`context` None) they say so instead of naming one."""
    note = note.strip()
    title = title_from_note(note)
    if context is None:
        prompt = f"Fix an issue that was flagged.\nWhat was noticed: {note}\n{PROMPT_CLOSING}"
        body = f"## What happens\n{note}\n"
        return IssueDraft(title, prompt, body)
    message = _message_line(context) if context.message_role else ""
    # A flag on one message was found at that message's time, not when the flag was raised.
    found_at = context.message_at or found_at
    prompt = (
        "Fix an issue found in another session.\n"
        f"Found in: {_where(context)} at {found_at:%H:%M}.\n"
        + (f"About the message: {message}\n" if message else "")
        + f"What was noticed: {note}\n"
        f"{PROMPT_CLOSING}"
    )
    body = f"## What happens\n{note}\n\n## Found in\nSession {_where(context)}, {_when(found_at)}.\n"
    if message:
        body += f"\n## The message\n{message}\n"
    if context.why:
        body += f"\n## Why that session started\n{context.why[:MAX_WHY]}\n"
    return IssueDraft(title, prompt, body)
