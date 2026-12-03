"""Builds the installable release package of the Ledger: a staging folder and a zip of it.

Standard library only. The repo root is the parent of this script's folder (override with `--root`).

  python scripts/build_release.py --version 1.4.0
  python scripts/build_release.py --version pr-98-425056d --out .scratch/release

`web/dist` and `widget/dist` must already be built (`npm run build` in each); the script fails when
either is missing. It copies the include list into `<out>/ledger-<version>/`, writes
`ledger-release.json` (version, commit, builtAt) at that folder's root, and zips the folder's
contents to `<out>/ledger-<version>.zip`, so the zip has no wrapping folder.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

MANIFEST = "ledger-release.json"

# Paths relative to the repo root. A folder is copied whole, minus the names in EXCLUDED_NAMES.
INCLUDE = (
    "web/dist",
    "widget/dist",
    "widget/package.json",
    "widget/package-lock.json",
    "widget/assets",
    "widget/scripts",
    "widget/Start-Widget.ps1",
    "widget/Start-Widget.vbs",
    "widget/Install-WidgetShortcut.ps1",
    "widget/Uninstall-WidgetShortcut.ps1",
    "widget/workouts",
    "api/app",
    "api/backup_history.py",
    "api/requirements.txt",
    "api/pyproject.toml",
    "hooks",
    "gateway",
    "scripts/Ledger-Common.ps1",
    "Install-Ledger.ps1",
    "Start-Ledger.ps1",
    "Stop-Ledger.ps1",
    ".env.example",
)
REQUIRED_BUILDS = ("web/dist", "widget/dist")

# Tests, dependency folders, git metadata and user state never ship, wherever they sit in the tree.
EXCLUDED_NAMES = frozenset(
    {"tests", "node_modules", ".venv", ".ledger", ".history", ".env", ".git", "__pycache__"}
)
EXCLUDED_SUFFIXES = (".pyc",)
VERSION_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")


class ReleaseError(RuntimeError):
    """A problem that stops the build."""


def is_excluded(path: Path) -> bool:
    """True for a file or folder the package never holds."""
    if path.name in EXCLUDED_NAMES or path.name.endswith(EXCLUDED_SUFFIXES):
        return True
    # The user's own widget routines live in workouts/mine, at any depth.
    return path.name == "mine" and path.parent.name == "workouts"


def check_version(version: str) -> str:
    if not VERSION_RE.match(version):
        raise ReleaseError(f"bad version {version!r}: use letters, digits, '.', '_' and '-' only")
    return version


def check_builds(root: Path) -> None:
    missing = [name for name in REQUIRED_BUILDS if not (root / name).is_dir()]
    if missing:
        raise ReleaseError(
            f"missing build output: {', '.join(missing)}. Run `npm run build` in web/ and widget/ first."
        )


def copy_entry(source: Path, target: Path) -> None:
    if source.is_dir():
        target.mkdir(parents=True, exist_ok=True)
        for child in sorted(source.iterdir()):
            if not is_excluded(child):
                copy_entry(child, target / child.name)
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, target)


def stage(root: Path, staging: Path) -> None:
    """Copy the include list into an empty `staging` folder."""
    if staging.exists():
        shutil.rmtree(staging)
    staging.mkdir(parents=True)
    for name in INCLUDE:
        source = root / name
        if not source.exists():
            raise ReleaseError(f"missing from the repo: {name}")
        copy_entry(source, staging / name)


def write_manifest(staging: Path, version: str, commit: str, built_at: str) -> None:
    manifest = {"version": version, "commit": commit, "builtAt": built_at}
    (staging / MANIFEST).write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


def zip_folder(staging: Path, zip_path: Path) -> None:
    zip_path.unlink(missing_ok=True)
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(staging.rglob("*")):
            if path.is_file():
                archive.write(path, path.relative_to(staging).as_posix())


def git_commit(root: Path) -> str:
    """The checked-out commit, or fail so a build never carries a made-up one."""
    try:
        result = subprocess.run(
            ["git", "-C", str(root), "rev-parse", "HEAD"],
            capture_output=True,
            text=True,
            check=True,
        )
    except (OSError, subprocess.CalledProcessError) as err:
        raise ReleaseError("cannot read the commit from git; pass --commit") from err
    return result.stdout.strip()


def build(root: Path, version: str, commit: str | None, out: Path) -> Path:
    """Build the package and return the zip's path."""
    check_version(version)
    check_builds(root)
    commit = commit or git_commit(root)
    staging = out / f"ledger-{version}"
    stage(root, staging)
    built_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    write_manifest(staging, version, commit, built_at)
    zip_path = out / f"ledger-{version}.zip"
    zip_folder(staging, zip_path)
    return zip_path


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Build the Ledger release package.")
    parser.add_argument("--version", required=True, help="1.4.0 for tag v1.4.0, or pr-<n>-<sha7>")
    parser.add_argument("--commit", help="commit the build is from (default: git rev-parse HEAD)")
    parser.add_argument("--out", default="release", help="folder for the staging folder and zip")
    parser.add_argument("--root", help="repo root (default: the parent of this script's folder)")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    root = Path(args.root).resolve() if args.root else Path(__file__).resolve().parents[1]
    try:
        zip_path = build(root, args.version, args.commit, Path(args.out).resolve())
    except ReleaseError as err:
        print(f"build_release: {err}", file=sys.stderr)
        return 1
    print(f"staging: {zip_path.with_suffix('')}")
    print(f"zip: {zip_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
