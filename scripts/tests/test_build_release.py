"""Tests for build_release.py, on a mock repo under pytest's temp folder."""
import json
import sys
import zipfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import build_release  # noqa: E402

COMMIT = "425056d0000000000000000000000000000000aa"

INCLUDED_FILES = [
    "web/dist/index.html",
    "web/dist/assets/app.js",
    "widget/dist/main/index.js",
    "widget/package.json",
    "widget/package-lock.json",
    "widget/assets/tray.png",
    "widget/scripts/copy-static.mjs",
    "widget/Start-Widget.ps1",
    "widget/Start-Widget.vbs",
    "widget/Install-WidgetShortcut.ps1",
    "widget/Uninstall-WidgetShortcut.ps1",
    "widget/workouts/README.md",
    "widget/workouts/starter/chin-tuck/routine.yaml",
    "api/app/main.py",
    "api/app/core/security.py",
    "api/backup_history.py",
    "api/requirements.txt",
    "api/pyproject.toml",
    "hooks/Install-ClaudeHooks.ps1",
    "hooks/ledgerScripts/Relay-PermissionRequest.ps1",
    "gateway/docker-compose.yml",
    "scripts/Ledger-Common.ps1",
    "Install-Ledger.ps1",
    "Start-Ledger.ps1",
    "Stop-Ledger.ps1",
    ".env.example",
]

EXCLUDED_FILES = [
    "api/app/tests/test_inside_app.py",
    "api/app/__pycache__/main.cpython-312.pyc",
    "api/app/core/stray.pyc",
    "api/tests/test_main.py",
    "api/.venv/pyvenv.cfg",
    "api/.ledger/settings.json",
    "api/.history/history.db",
    "api/app/.ledger/settings.json",
    "widget/node_modules/electron/index.js",
    "widget/tests/poller.test.ts",
    "widget/workouts/mine/my-routine/routine.yaml",
    "hooks/node_modules/x/index.js",
    "hooks/.git/config",
    "web/node_modules/vite/index.js",
    "scripts/tests/test_check_docs.py",
    "scripts/check_docs.py",
    ".env",
    ".git/HEAD",
    "openspec/specs/x/spec.md",
]


def _write(root, relative):
    path = root / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"content of {relative}\n", encoding="utf-8")


@pytest.fixture
def repo(tmp_path):
    root = tmp_path / "repo"
    for relative in INCLUDED_FILES + EXCLUDED_FILES:
        _write(root, relative)
    return root


def _build(repo, tmp_path, version="1.4.0", commit=COMMIT):
    return build_release.build(repo, version, commit, tmp_path / "out")


def _zip_names(zip_path):
    with zipfile.ZipFile(zip_path) as archive:
        return set(archive.namelist())


def test_zip_holds_every_included_file(repo, tmp_path):
    names = _zip_names(_build(repo, tmp_path))
    assert set(INCLUDED_FILES) <= names


def test_zip_holds_none_of_the_excluded_files(repo, tmp_path):
    names = _zip_names(_build(repo, tmp_path))
    assert names.isdisjoint(EXCLUDED_FILES)


def test_staging_folder_matches_the_zip(repo, tmp_path):
    zip_path = _build(repo, tmp_path)
    staging = tmp_path / "out" / "ledger-1.4.0"
    staged = {p.relative_to(staging).as_posix() for p in staging.rglob("*") if p.is_file()}
    assert staged == _zip_names(zip_path)


def test_manifest_names_version_commit_and_build_time(repo, tmp_path):
    zip_path = _build(repo, tmp_path, version="1.4.0")
    with zipfile.ZipFile(zip_path) as archive:
        manifest = json.loads(archive.read("ledger-release.json"))
    assert manifest["version"] == "1.4.0"
    assert manifest["commit"] == COMMIT
    assert manifest["builtAt"].endswith("Z")


def test_pull_request_version_is_kept_as_given(repo, tmp_path):
    zip_path = _build(repo, tmp_path, version="pr-98-425056d")
    assert zip_path.name == "ledger-pr-98-425056d.zip"
    with zipfile.ZipFile(zip_path) as archive:
        assert json.loads(archive.read("ledger-release.json"))["version"] == "pr-98-425056d"


@pytest.mark.parametrize("missing", ["web/dist", "widget/dist"])
def test_missing_dist_fails_and_builds_nothing(repo, tmp_path, missing):
    import shutil

    shutil.rmtree(repo / missing)
    with pytest.raises(build_release.ReleaseError, match=missing):
        _build(repo, tmp_path)
    assert not (tmp_path / "out").exists()


def test_main_exits_nonzero_with_a_message_when_dist_is_missing(repo, tmp_path, capsys):
    import shutil

    shutil.rmtree(repo / "web/dist")
    code = build_release.main(
        ["--version", "1.4.0", "--commit", COMMIT, "--root", str(repo), "--out", str(tmp_path / "out")]
    )
    assert code == 1
    assert "web/dist" in capsys.readouterr().err


def test_main_builds_a_zip_and_exits_zero(repo, tmp_path, capsys):
    code = build_release.main(
        ["--version", "1.4.0", "--commit", COMMIT, "--root", str(repo), "--out", str(tmp_path / "out")]
    )
    assert code == 0
    assert (tmp_path / "out" / "ledger-1.4.0.zip").is_file()
    assert "ledger-1.4.0.zip" in capsys.readouterr().out


@pytest.mark.parametrize("version", ["", "../x", "1.4.0 beta", "-1"])
def test_bad_version_is_refused(repo, tmp_path, version):
    with pytest.raises(build_release.ReleaseError, match="bad version"):
        _build(repo, tmp_path, version=version)


def test_rebuild_replaces_the_staging_folder(repo, tmp_path):
    _build(repo, tmp_path)
    stale = tmp_path / "out" / "ledger-1.4.0" / "stale.txt"
    stale.write_text("old", encoding="utf-8")
    zip_path = _build(repo, tmp_path)
    assert "stale.txt" not in _zip_names(zip_path)
