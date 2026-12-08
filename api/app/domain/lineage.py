"""Who started whom: child sessions under a parent session, subagents under a session or a subagent.

Plain Python over the records the SQLite snapshot holds, so a list or a detail request never
re-reads a transcript.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional, Sequence

from app.repositories.claude_transcripts import ClaudeSubagent, ClaudeTranscript


@dataclass
class SubagentNode:
    agent: ClaudeSubagent
    children: list["SubagentNode"] = field(default_factory=list)


def subagent_tree(agents: Sequence[ClaudeSubagent]) -> list[SubagentNode]:
    """One session's subagents as a tree, in the order given. An agent whose parent agent is not
    among `agents` sits at the top."""
    nodes = {agent.agent_id: SubagentNode(agent) for agent in agents}
    roots: list[SubagentNode] = []
    for agent in agents:
        parent = nodes.get(agent.parent_agent_id) if agent.parent_agent_id else None
        (roots if parent is None or parent.agent is agent else parent.children).append(nodes[agent.agent_id])
    return roots


class Lineage:
    """Parent, child and subagent lookups over every session the app knows."""

    def __init__(self, transcripts: Sequence[ClaudeTranscript], subagents: Sequence[ClaudeSubagent]):
        self._by_id = {t.session_id: t for t in transcripts}
        self._parent_of: dict[str, str] = {}
        self._children_of: dict[str, list[ClaudeTranscript]] = {}
        for transcript in transcripts:
            parent = transcript.parent_session_id
            # A stored parent id can outlive its session (deleted); that session is then an orphan.
            if parent and parent != transcript.session_id and parent in self._by_id:
                self._parent_of[transcript.session_id] = parent
                self._children_of.setdefault(parent, []).append(transcript)
        self._subagents_of: dict[str, list[ClaudeSubagent]] = {}
        for agent in subagents:
            self._subagents_of.setdefault(agent.session_id, []).append(agent)

    def parent_id(self, session_id: str) -> Optional[str]:
        return self._parent_of.get(session_id)

    def parent(self, session_id: str) -> Optional[ClaudeTranscript]:
        parent_id = self.parent_id(session_id)
        return self._by_id[parent_id] if parent_id else None

    def children(self, session_id: str) -> list[ClaudeTranscript]:
        return list(self._children_of.get(session_id, []))

    def subagents(self, session_id: str) -> list[ClaudeSubagent]:
        return list(self._subagents_of.get(session_id, []))

    def subagent_count(self, session_id: str) -> int:
        return len(self._subagents_of.get(session_id, []))

    def child_count(self, session_id: str) -> int:
        return len(self._children_of.get(session_id, []))

    def top_level(self, transcripts: Sequence[ClaudeTranscript]) -> list[ClaudeTranscript]:
        """`transcripts` without the sessions that have a parent (orphans stay)."""
        return [t for t in transcripts if t.session_id not in self._parent_of]

    def total_with_children(self, session_id: str) -> float:
        """The session's own cost plus its child sessions' costs at every depth. Subagents are not
        added: a session's cost already includes them."""
        total, seen, pending = 0.0, set(), [session_id]
        while pending:
            current = pending.pop()
            if current in seen:
                continue
            seen.add(current)
            total += self._by_id[current].cost
            pending.extend(child.session_id for child in self._children_of.get(current, []))
        return total
