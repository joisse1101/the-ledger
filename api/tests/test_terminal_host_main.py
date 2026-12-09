"""`python -m app.terminal_host` sets logging up as the backend does, into its own file.

`main` runs in-process with the host's `run` stubbed, so no host starts, no socket opens and no `claude` runs.
The autouse fixtures in `conftest.py` point `LEDGER_LOG_DIR` at a temp folder and reset the handlers.
"""

from __future__ import annotations

import json
import logging
import os
import sys
from pathlib import Path

from app.terminal_host import __main__ as host_main


def run_main(monkeypatch, tmp_path: Path, stub) -> None:
    monkeypatch.setattr(sys, "argv", ["app.terminal_host", "--ledger", str(tmp_path / "host-ledger")])
    monkeypatch.setattr(host_main, "run", stub)
    host_main.main()


def test_host_logs_to_terminal_host_jsonl_and_never_to_backend_jsonl(tmp_path, monkeypatch):
    async def stub_run(ledger_dir: Path) -> None:
        logging.getLogger("app.terminal_host.test").info("host is running")

    run_main(monkeypatch, tmp_path, stub_run)

    log_dir = Path(os.environ["LEDGER_LOG_DIR"])
    lines = [json.loads(line) for line in (log_dir / "terminal-host.jsonl").read_text(encoding="utf-8").splitlines()]
    assert [line["body"] for line in lines] == ["host is running"]
    assert lines[0]["resource"]["service.name"] == "terminal-host"
    assert not (log_dir / "backend.jsonl").exists()
