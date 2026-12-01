"""Which Live session a portal terminal runs.

A new portal session passes `--session-id`, so its terminal id is its Claude session id. Continue and
resume keep the id of the session they open, which the portal cannot know up front, so those are matched
by process: the registry's pid for the Live session is the portal's child process or one of its
descendants.
"""

from __future__ import annotations

from typing import Any, Iterable, Mapping, Optional

# Far deeper than claude -> cmd shim -> pty child; the bound only stops a cycle in a stale snapshot.
MAX_ANCESTORS = 32


def _is_descendant(pid: int, portal_pids: Mapping[int, str], parents: Mapping[int, int]) -> Optional[str]:
    seen: set[int] = set()
    current: Optional[int] = pid
    while current is not None and current not in seen and len(seen) < MAX_ANCESTORS:
        if current in portal_pids:
            return portal_pids[current]
        seen.add(current)
        current = parents.get(current)
    return None


def _terminal_of_any_process(
    item: Mapping[str, Any], portal_pids: Mapping[int, str], parents: Mapping[int, int]
) -> Optional[str]:
    # A merged item lists every process of the session in `pids`; older items only carry `pid`.
    pids = item.get("pids") or [item.get("pid")]
    for pid in pids:
        terminal_id = _is_descendant(pid, portal_pids, parents) if isinstance(pid, int) else None
        if terminal_id is not None:
            return terminal_id
    return None


def link_live_to_terminals(
    live_items: Iterable[Mapping[str, Any]],
    portal_sessions: Iterable[Mapping[str, Any]],
    parents: Mapping[int, int],
) -> dict[str, str]:
    """Live session id -> terminal id, for each live session a running portal session runs.

    Order: the live session id is the terminal id (a new session), else the live session's pids (any of
    them) have a portal session's pid among themselves and their ancestors (continue and resume).
    """
    running = [s for s in portal_sessions if s.get("status") == "running"]
    terminal_ids = {s["id"] for s in running}
    portal_pids = {s["pid"]: s["id"] for s in running if isinstance(s.get("pid"), int)}
    links: dict[str, str] = {}
    for item in live_items:
        session_id = item["session_id"]
        if session_id in terminal_ids:
            links[session_id] = session_id
            continue
        terminal_id = _terminal_of_any_process(item, portal_pids, parents)
        if terminal_id is not None:
            links[session_id] = terminal_id
    return links
