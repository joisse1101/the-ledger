"""`python -m app.terminal_host [--ledger DIR]`: run the host until its idle timer ends it."""

from __future__ import annotations

import argparse
import asyncio
import logging
from pathlib import Path

from app.core.terminal_host import default_ledger_dir
from app.terminal_host.pty_backend import TaskkillTreeKiller, WinPtyBackend
from app.terminal_host.server import HostServer
from app.terminal_host.sessions import SessionManager


async def run(ledger_dir: Path) -> None:
    manager = SessionManager(WinPtyBackend(), TaskkillTreeKiller(), ledger_dir)
    server = HostServer(manager, ledger_dir)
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
    try:
        asyncio.run(run(args.ledger))
    except KeyboardInterrupt:
        pass


main()
