"""Where the work stopped: the message, checkpoint or Started row a handover is made from.

The server reads the point's text itself and flags it with the handover's follow-up. Nothing here saves or calls
Claude."""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from typing import Callable, Optional

from app.repositories import checkpoint_flag_store, message_flag_store
from app.services import checkpoint_flag_service, checkpoint_service, message_flag_service
from app.services.errors import Conflict

# The longest part of a point's text the handover prompt quotes.
TEXT_CHARS = 4_000


@dataclass(frozen=True)
class Point:
    """Exactly one of the three is set."""

    message_index: Optional[int] = None
    checkpoint_id: Optional[int] = None
    started: bool = False


@dataclass(frozen=True)
class ResolvedPoint:
    text: str  # what the handover prompt quotes
    attach: Callable[[sqlite3.Connection, int, str], object]  # saves the flag: transaction, follow-up id, time


def resolve(session_id: str, point: Point) -> ResolvedPoint:
    """The point as the handover prompt quotes it and as it is flagged. NotFound for an unknown one, Conflict
    for one that is flagged already, InvalidInput for one that cannot be flagged."""
    if point.message_index is not None:
        found = message_flag_service.flaggable(session_id, point.message_index)
        if message_flag_service.already_flagged(session_id, found):
            raise Conflict("This message is already flagged")
        message_flag = message_flag_service.new_flag_of(session_id, found)
        text = f"{found.message.role.capitalize()} message: {(found.message.text or '')[:TEXT_CHARS]}"
        return ResolvedPoint(text, _attach(message_flag_store.insert_flag, message_flag))
    checkpoint_flag = checkpoint_flag_service.new_flag_of(session_id, point.checkpoint_id)
    if checkpoint_flag_store.get_for_row(session_id, point.checkpoint_id) is not None:
        raise Conflict("This row is already flagged")
    _, row_text = checkpoint_service.read_row(session_id, point.checkpoint_id)
    label = "The session's first prompt" if point.checkpoint_id is None else "Checkpoint"
    return ResolvedPoint(
        f"{label}: {row_text[:TEXT_CHARS]}", _attach(checkpoint_flag_store.insert_flag, checkpoint_flag)
    )


def _attach(insert: Callable[..., int], flag: object) -> Callable[[sqlite3.Connection, int, str], object]:
    return lambda conn, follow_up_id, created_at: insert(conn, flag, follow_up_id, created_at)
