"""Session lineage links: which session started which, as the lineage hook recorded them."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Collection, Optional

from app.repositories.db import paths

# (size, mtime_ns) -> links, per file, so a refresh re-reads the file only when it changed.
_links_cache: dict[str, tuple[tuple[int, int], dict[str, str]]] = {}


def _link_of(line: str) -> Optional[tuple[str, str]]:
    """`(child, parent)` from one JSON line, or None when the line is malformed or a self link."""
    try:
        record: Any = json.loads(line)
    except ValueError:
        return None
    if not isinstance(record, dict):
        return None
    child, parent = record.get("child"), record.get("parent")
    if not isinstance(child, str) or not isinstance(parent, str):
        return None
    if not child or not parent or child == parent:
        return None
    return child, parent


def _parse_links(path: Path) -> dict[str, str]:
    """Parent per child: the earliest recorded parent wins; repeated records count once."""
    parent_of: dict[str, str] = {}
    with path.open(encoding="utf-8", errors="replace") as links_file:
        for line in links_file:
            link = _link_of(line)
            if link is not None:
                parent_of.setdefault(*link)
    return parent_of


def read_links(path: Optional[Path] = None) -> dict[str, str]:
    """Parent id per child id from the links file; empty when the file is missing or unreadable."""
    links_path = paths.session_links_path() if path is None else path
    try:
        stat = links_path.stat()
        key = (stat.st_size, stat.st_mtime_ns)
        cached = _links_cache.get(str(links_path))
        if cached is not None and cached[0] == key:
            return dict(cached[1])
        parent_of = _parse_links(links_path)
    except OSError:
        _links_cache.pop(str(links_path), None)
        return {}
    _links_cache[str(links_path)] = (key, parent_of)
    return dict(parent_of)


def resolve_parents(parent_of: dict[str, str], known_ids: Collection[str]) -> dict[str, str]:
    """The links to show: a link to a session in neither store is dropped, and so is a link that
    would make a session its own ancestor (links are taken in file order, the later one loses)."""
    accepted: dict[str, str] = {}
    for child, parent in parent_of.items():
        if parent not in known_ids:
            continue
        ancestor: Optional[str] = parent
        while ancestor is not None and ancestor != child:
            ancestor = accepted.get(ancestor)
        if ancestor is None:
            accepted[child] = parent
    return accepted
