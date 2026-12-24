"""The name a session is shown by. Pure, so every service can use it."""

from __future__ import annotations

from typing import Any

_TITLE_FALLBACK = 60


def title_of(transcript: Any, session_id: str) -> str:
    """A session's title, else the start of its first prompt, else its id (also with no transcript)."""
    if transcript is None:
        return session_id
    return transcript.title or transcript.first_prompt[:_TITLE_FALLBACK] or session_id
