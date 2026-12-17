"""Terminal links: the parent process chain the lineage hook recorded for each session."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

from app.repositories.db import paths

# Names of the process that owns VS Code's windows (compared lower-case).
VSCODE_PROCESS_NAMES = frozenset({"code.exe", "code - insiders.exe"})


@dataclass(frozen=True)
class Process:
    pid: int
    name: str
    start: str


@dataclass(frozen=True)
class TerminalLink:
    session_id: str
    cwd: str
    chain: tuple[Process, ...]
    vscode_pid: int


def _process_of(raw: Any) -> Optional[Process]:
    if not isinstance(raw, dict):
        return None
    pid, name, start = raw.get("pid"), raw.get("name"), raw.get("start")
    if not isinstance(pid, int) or not isinstance(name, str) or not isinstance(start, str):
        return None
    return Process(pid, name, start)


def _link_of(line: str) -> Optional[TerminalLink]:
    try:
        record: Any = json.loads(line)
    except ValueError:
        return None
    if not isinstance(record, dict) or not isinstance(record.get("session"), str) or not record["session"]:
        return None
    chain = record.get("chain")
    processes = tuple(p for p in map(_process_of, chain if isinstance(chain, list) else []) if p is not None)
    cwd, vscode_pid = record.get("cwd"), record.get("vscode_pid")
    return TerminalLink(
        session_id=record["session"],
        cwd=cwd if isinstance(cwd, str) else "",
        chain=processes,
        vscode_pid=vscode_pid if isinstance(vscode_pid, int) else 0,
    )


def read_link(session_id: str, path: Optional[Path] = None) -> Optional[TerminalLink]:
    """The latest link recorded for a session, or None when there is none or the file is unreadable."""
    links_path = paths.session_terminals_path() if path is None else path
    latest: Optional[TerminalLink] = None
    try:
        with links_path.open(encoding="utf-8", errors="replace") as links_file:
            for line in links_file:
                link = _link_of(line)
                if link is not None and link.session_id == session_id:
                    latest = link
    except OSError:
        return None
    return latest


def window_host(link: TerminalLink) -> Optional[Process]:
    """The process that owns the session's VS Code window: the topmost VS Code process in the chain.
    The recorded `VSCODE_PID` stands in when the chain names none but still has that process."""
    hosts = [p for p in link.chain if p.name.lower() in VSCODE_PROCESS_NAMES]
    if hosts:
        return hosts[-1]
    return next((p for p in link.chain if p.pid == link.vscode_pid), None)
