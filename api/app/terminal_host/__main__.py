"""`python -m app.terminal_host [--ledger DIR]`: run the host until its idle timer ends it."""

from __future__ import annotations

import argparse
import asyncio
import logging
import os
from pathlib import Path

from app.core.terminal_host import default_ledger_dir, default_registry_dir
from app.terminal_host.permissions import DecisionBroker
from app.terminal_host.server import HostServer
from app.terminal_host.sessions import SessionManager, scrub_parent_session_markers
from app.terminal_host.tree_killer import TaskkillTreeKiller


async def run(ledger_dir: Path) -> None:
    broker = DecisionBroker()
    manager = SessionManager(
        TaskkillTreeKiller(),
        ledger_dir,
        can_use_tool_factory=broker.factory_for,
        registry_dir=default_registry_dir(),
    )
    server = HostServer(manager, ledger_dir, on_backend_url=broker.set_backend_url)
    await server.start()
    try:
        await server.wait_stopped()
    finally:
        await manager.end_all()
        await server.stop()


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.terminal_host")
    parser.add_argument("--ledger", type=Path, default=default_ledger_dir(), help="folder for terminal-host.json")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    scrub_parent_session_markers(os.environ)
    try:
        asyncio.run(run(args.ledger))
    except KeyboardInterrupt:
        pass


main()
