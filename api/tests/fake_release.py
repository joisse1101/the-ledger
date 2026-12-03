"""A fake stable install for the PowerShell tests: `<home>/app/<version>` holding copies of chosen
repo files, and `<home>/app/current` as a real directory junction (needs no admin) pointing at it."""

import os
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]


def make_release(home: Path, files: list[str], version: str = "1.0.0") -> Path:
    """Copy the repo-relative `files` into `app/<version>`, add a manifest, link `app/current` to it."""
    release = home / "app" / version
    for relative in files:
        target = release / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(REPO_ROOT / relative, target)
    (release / "ledger-release.json").write_text(f'{{"version": "{version}"}}', encoding="utf-8")
    current = home / "app" / "current"
    result = subprocess.run(["cmd", "/c", "mklink", "/J", str(current), str(release)], capture_output=True, text=True, check=False)
    assert result.returncode == 0, result.stdout + result.stderr
    return current


@pytest.fixture
def stable_home(tmp_path, monkeypatch):
    """An empty stable home under tmp_path, set as LEDGER_STABLE_HOME; the junction is removed on teardown."""
    home = tmp_path / "stable-home"
    home.mkdir()
    monkeypatch.setenv("LEDGER_STABLE_HOME", str(home))
    yield home
    current = home / "app" / "current"
    if current.exists():
        os.rmdir(current)  # removes the junction only, never what it points at
