"""The JSON shape of a session's context detail."""

from __future__ import annotations

from typing import Optional

from app.domain import lineage
from app.domain.context import models
from app.repositories import claude_transcripts
from app.schemas.common import iso
from app.schemas.transcripts import transcript_item

def breakdown_json(breakdown: Optional[models.Breakdown]) -> Optional[dict]:
    if breakdown is None:
        return None
    return {
        "snapshots": [
            {
                "position": snapshot.position,
                "categories": [
                    {
                        "name": category.name,
                        "tokens": category.tokens,
                        "items": [{"label": item.label, "tokens": item.tokens} for item in category.items],
                    }
                    for category in snapshot.categories
                ],
            }
            for snapshot in breakdown.snapshots
        ],
        "turns": [
            {
                "snapshot": row.snapshot,
                "growth": [{"tool": g.tool, "tokens": g.tokens} for g in row.growth],
                "remainder": row.remainder,
            }
            for row in breakdown.turns
        ],
    }


def detail_json(detail: models.SessionDetail) -> dict:
    attribution = detail.attribution
    return {
        "turns": [
            {
                "message_id": turn.message_id,
                "timestamp": iso(turn.timestamp),
                "new": turn.new,
                "cache_read": turn.cache_read,
                "cache_written": turn.cache_written,
                "output": turn.output,
                "context": turn.context,
                "tools": [{"name": tool.name, "hint": tool.hint} for tool in turn.tools],
                "cache_miss": turn.cache_miss,
            }
            for turn in detail.turns
        ],
        "compactions": [
            {"position": c.position, "trigger": c.trigger, "pre_tokens": c.pre_tokens}
            for c in detail.compactions
        ],
        "attribution": {
            "floor": attribution.floor,
            "current": attribution.current,
            "by_tool": [{"tool": g.tool, "tokens": g.tokens, "uses": g.uses} for g in attribution.by_tool],
            "largest": [
                {"index": i.index, "tokens": i.tokens, "tool": i.tool, "hint": i.hint}
                for i in attribution.largest
            ],
        },
        "breakdown": breakdown_json(detail.breakdown),
    }


def recap_json(transcript: Optional[claude_transcripts.ClaudeTranscript], live_item: Optional[dict]) -> Optional[dict]:
    """The dialog's header facts, from the snapshot row if there is one, else the live registry."""
    if transcript is not None:
        context = transcript.context
        messages = transcript.message_count
        recap = {
            "title": transcript.title,
            "version": transcript.version,
            "last_message": transcript.last_message,
            "first_prompt": transcript.first_prompt,
            "started_at": iso(transcript.started_at),
            "updated_at": iso(transcript.updated_at),
            "message_count": messages,
            "cost": transcript.cost,
            "cost_source": transcript.cost_source,
            "unpriced_models": transcript.unpriced_models,
            "cost_state_flagged": transcript.cost_state_flagged,
            "folder": transcript.folder,
            "folder_exists": transcript.folder_exists,
        }
    elif live_item is not None:
        # Brand new: the registry knows it, the snapshot doesn't yet.
        context = live_item["context"]["size"] if live_item["context"] else None
        messages = None
        recap = {
            "title": live_item["title"],
            "version": None,
            "last_message": live_item["last_message"],
            "first_prompt": live_item["first_prompt"],
            "started_at": live_item["started_at"],
            "updated_at": live_item["updated_at"],
            "message_count": None,
            "cost": None,
            "cost_source": None,
            "unpriced_models": [],
            "cost_state_flagged": False,
            "folder": "",
            "folder_exists": False,
        }
    else:
        return None
    recap["context"] = context
    recap["avg_tokens_per_message"] = round(context / messages) if context and messages else None
    return recap


def subagent_json(node: lineage.SubagentNode) -> dict:
    agent = node.agent
    return {
        "agent_id": agent.agent_id,
        "agent_type": agent.agent_type,
        "description": agent.description,
        "model": agent.model,
        "started_at": iso(agent.started_at),
        "updated_at": iso(agent.updated_at),
        "message_count": agent.message_count,
        "cost": agent.cost,
        "unpriced_models": agent.unpriced_models,
        "depth": agent.depth,
        "children": [subagent_json(child) for child in node.children],
    }


def _children_json(children, live_ids: set[str], lineage_: lineage.Lineage) -> list[dict]:
    return [transcript_item(child, live_ids, lineage_) for child in children]


def helpers_json(helpers) -> dict:
    """A session's subagents and child sessions: `helpers` is a `session_service.SessionHelpers`."""
    return {
        "session_id": helpers.session_id,
        "subagents": [subagent_json(node) for node in helpers.subagents],
        "children": _children_json(helpers.children, helpers.live_ids, helpers.lineage),
    }


def session_json(view) -> dict:
    """One session's body: `view` is a `session_service.SessionView`."""
    session_id = view.session_id
    known = view.transcript is not None
    parent = view.lineage.parent(session_id)
    return {
        "session_id": session_id,
        "live": view.live,
        "recap": recap_json(view.transcript, view.live_item),
        "readable": view.detail is not None,
        "detail": detail_json(view.detail) if view.detail is not None else None,
        "parent": {"session_id": parent.session_id, "title": parent.title} if parent else None,
        "subagents": [subagent_json(node) for node in lineage.subagent_tree(view.lineage.subagents(session_id))],
        "children": _children_json(view.lineage.children(session_id), view.live_ids, view.lineage),
        "total_with_children": view.lineage.total_with_children(session_id) if known else None,
    }
