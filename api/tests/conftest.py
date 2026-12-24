import json
from pathlib import Path

import pytest

from app import deps
from app.core import log_setup
from app.repositories.db import paths
from log_events import logged  # noqa: F401  (fixture)


@pytest.fixture
def isolated_db(tmp_path, monkeypatch):
    """Point the db paths at a throwaway db/config/projects-dir under tmp_path
    so tests never touch the real ~/.claude.json or ~/.claude/projects/."""
    db_file = tmp_path / "ledger.db"
    history_db_file = tmp_path / "history.db"
    config_file = tmp_path / "claude.json"
    projects_dir = tmp_path / "projects"
    projects_dir.mkdir()

    monkeypatch.setattr(paths, "db_path", lambda: db_file)
    monkeypatch.setattr(paths, "history_db_path", lambda: history_db_file)
    monkeypatch.setattr(paths, "session_links_path", lambda: tmp_path / "session-links.jsonl")
    monkeypatch.setattr(paths, "config_path", lambda: config_file)
    monkeypatch.setattr(paths, "projects_dir", lambda: projects_dir)
    monkeypatch.setattr(paths, "claude_dir", lambda: tmp_path / "claude-home")

    return tmp_path


@pytest.fixture
def write_config():
    def _write(path: Path, projects: dict) -> None:
        path.write_text(json.dumps({"projects": projects}), encoding="utf-8")

    return _write


@pytest.fixture
def write_transcript():
    def _write(path: Path, lines: list[dict]) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("w", encoding="utf-8") as f:
            for entry in lines:
                f.write(json.dumps(entry) + "\n")

    return _write


class _InertRemote:
    """Stands in for deps.remote so no test starts, stops or probes real Docker."""

    def status(self):
        return {"state": "off", "step": None, "reason": None}

    def is_ready(self):
        return False

    def start(self):
        pass

    def stop(self):
        pass

    def stop_leftovers(self):
        pass


@pytest.fixture(autouse=True)
def no_real_remote_mode(monkeypatch):
    """Remote mode drives real Docker, so every test gets an inert one unless it installs its own.
    cli.main(--reload) also exports the ports for the reload subprocess: set-then-unset makes
    monkeypatch restore the environment afterwards."""
    monkeypatch.setattr(deps, "remote", _InertRemote())
    for name in ("LEDGER_PORT", "LEDGER_FRONTEND_PORT"):
        monkeypatch.setenv(name, "0")
        monkeypatch.delenv(name)


@pytest.fixture(autouse=True)
def isolated_settings(tmp_path, monkeypatch):
    """Point the settings file at tmp_path, so no test reads or writes the real api/.ledger/settings.json."""
    path = tmp_path / "settings.json"
    monkeypatch.setenv("LEDGER_SETTINGS_PATH", str(path))
    return path


@pytest.fixture(autouse=True)
def isolated_mcp_keys(tmp_path, monkeypatch):
    """Point the MCP key file at tmp_path, so no test reads or writes the real api/.ledger/mcp-keys.json."""
    monkeypatch.setenv("LEDGER_MCP_KEYS_PATH", str(tmp_path / "mcp-keys.json"))


@pytest.fixture(autouse=True)
def isolated_log_dir(tmp_path, monkeypatch):
    """Point the log folder at tmp_path, so no test writes a log file under the real api/.ledger/logs."""
    monkeypatch.setenv("LEDGER_LOG_DIR", str(tmp_path / "logs"))


@pytest.fixture(autouse=True)
def reset_logging_setup():
    """Remove the handlers log_setup.configure added and close their files after each test (Windows cannot
    delete an open file), and put the root logger's level back."""
    yield
    log_setup.reset()


@pytest.fixture(autouse=True)
def _no_real_stable_home(tmp_path, monkeypatch):
    """Point LEDGER_STABLE_HOME at an empty folder so no test (or PowerShell script a test runs)
    sees the user's real LOCALAPPDATA Ledger folder. A test that needs a stable home sets its own."""
    monkeypatch.setenv("LEDGER_STABLE_HOME", str(tmp_path / "no-stable-home"))


@pytest.fixture(autouse=True)
def _no_leftover_claude_runs():
    """Forget the in-memory Claude runs before and after each test, so no run leaks between tests."""
    from app.services import claude_run_service

    claude_run_service.reset()
    yield
    claude_run_service.wait_all()
    claude_run_service.reset()
