"""A transcript's conversation as plain messages, parsed from its JSONL lines.

Pure: it takes lines and never opens a file. By default it keeps the text the user typed and the
text Claude wrote; with `include_tool_activity` it also keeps tool calls and their results. Thinking,
system and meta entries, compaction summaries and sub-agent (sidechain) entries are always dropped.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, replace
from typing import Any, Iterable, Iterator, Optional

MAX_FIELD_CHARS = 20_000
EXCERPT_CHARS = 400  # what a flag keeps of a message, so the evidence still reads once the transcript is gone

# Tags Claude Code wraps around turns the user did not type: a slash command's expansion, its
# output, or injected context.
_NOT_TYPED_PREFIXES = ("<command-", "<local-command-", "<system-reminder>")


@dataclass(frozen=True)
class Message:
    role: str  # "user" or "assistant"
    kind: str  # "text", "tool_use" or "tool_result"
    timestamp: Optional[str]
    text: Optional[str] = None  # kind "text" and "tool_result"
    name: Optional[str] = None  # kind "tool_use"
    input: Optional[str] = None  # kind "tool_use": the input as JSON text
    truncated: bool = False
    is_error: Optional[bool] = None  # kind "tool_result": True when the tool reported a failure, else left out
    tool_use_id: Optional[str] = None  # kinds "tool_use" and "tool_result": the call's id, which pairs a result with its call
    uuid: Optional[str] = None  # the transcript entry it came from; the browser merges history with live events by it


def _cap(text: str) -> tuple[str, bool]:
    if len(text) > MAX_FIELD_CHARS:
        return text[:MAX_FIELD_CHARS], True
    return text, False


def _blocks(content: Any) -> list[dict]:
    if isinstance(content, str):
        return [{"type": "text", "text": content}]
    if isinstance(content, list):
        return [block for block in content if isinstance(block, dict)]
    return []


def _result_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = [b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text"]
        return "\n\n".join(part for part in parts if isinstance(part, str) and part)
    return ""


def _id_of(block: dict, field: str) -> Optional[str]:
    value = block.get(field)
    return value if isinstance(value, str) and value else None


def _text_message(role: str, timestamp: Optional[str], text: Any) -> Optional[Message]:
    if not isinstance(text, str) or not text.strip():
        return None
    if role == "user" and text.lstrip().startswith(_NOT_TYPED_PREFIXES):
        return None
    capped, truncated = _cap(text)
    return Message(role, "text", timestamp, text=capped, truncated=truncated)


def _block_message(
    role: str, timestamp: Optional[str], block: dict, include_tool_activity: bool
) -> Optional[Message]:
    kind = block.get("type")
    if kind == "text":
        return _text_message(role, timestamp, block.get("text"))
    if not include_tool_activity:
        return None
    if kind == "tool_use":
        raw = json.dumps(block.get("input", {}), ensure_ascii=False)
        capped, truncated = _cap(raw)
        name = block.get("name") if isinstance(block.get("name"), str) else ""
        return Message(role, "tool_use", timestamp, name=name, input=capped, truncated=truncated, tool_use_id=_id_of(block, "id"))
    if kind == "tool_result":
        capped, truncated = _cap(_result_text(block.get("content")))
        failed = True if block.get("is_error") is True else None
        return Message(
            role, "tool_result", timestamp, text=capped, truncated=truncated, is_error=failed,
            tool_use_id=_id_of(block, "tool_use_id"),
        )
    return None  # thinking and any block type not known


def parse_entry(entry: Any, include_tool_activity: bool = False) -> list[Message]:
    """The messages one transcript entry holds, in order; empty when it holds none worth keeping."""
    if not isinstance(entry, dict):
        return []
    role = entry.get("type")
    if role not in ("user", "assistant"):
        return []
    if entry.get("isMeta") or entry.get("isSidechain") or entry.get("isCompactSummary"):
        return []
    message = entry.get("message")
    if not isinstance(message, dict):
        return []
    timestamp = entry.get("timestamp") if isinstance(entry.get("timestamp"), str) else None
    parsed = (
        _block_message(role, timestamp, block, include_tool_activity) for block in _blocks(message.get("content"))
    )
    entry_uuid = entry.get("uuid") if isinstance(entry.get("uuid"), str) else None
    return [replace(m, uuid=entry_uuid) for m in parsed if m is not None]


def parse_messages(lines: Iterable[str], include_tool_activity: bool = False) -> Iterator[Message]:
    """Messages from transcript lines, lazily and in file order. Malformed lines are skipped."""
    for line in lines:
        try:
            entry = json.loads(line)
        except ValueError:
            continue
        yield from parse_entry(entry, include_tool_activity)


@dataclass(frozen=True)
class AnchoredMessage:
    """A message with the place a flag stores: `index` counts every message with tool activity included,
    and `block_position` is its position among the messages of its transcript entry."""

    index: int
    block_position: int
    message: Message


def anchor_messages(messages: Iterable[Message]) -> Iterator[AnchoredMessage]:
    """Number messages parsed with tool activity included. A message of an entry without a uuid
    always has block position 0, because it has no anchor to be unique within."""
    previous_uuid: Optional[str] = None
    position = 0
    for index, message in enumerate(messages):
        if message.uuid is not None and message.uuid == previous_uuid:
            position += 1
        else:
            position = 0
        previous_uuid = message.uuid
        yield AnchoredMessage(index, position, message)


def excerpt_of(text: Optional[str]) -> str:
    """The text a flag keeps: the start of the message, capped."""
    return (text or "")[:EXCERPT_CHARS]
