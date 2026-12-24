"""Install-Ledger.ps1 installing, upgrading and rolling back the stable copy, run for real against a sandbox.

A mock repo (real installer, helper, hooks and widget shortcut script; dummy everything else) is packed
by scripts/build_release.py into a zip. Everything the installer touches is redirected: LEDGER_STABLE_HOME
and USERPROFILE are throwaway folders, the shortcuts go to throwaway folders and the backup task has a
unique name that is removed afterwards. Stopping and starting the stable copy, the dependency repair, the
checkout-backend check and the import question are replaced through the installer's test-only -StubsFile,
which logs each call, so nothing is installed, started or stopped. Stdin is closed, so a question that was
asked instead of pre-answered shows up as a skip, never a hang.
"""

import json
import os
import shutil
import subprocess
import sys
import uuid
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
INSTALLER = ROOT / "Install-Ledger.ps1"
sys.path.insert(0, str(ROOT / "scripts"))

import build_release  # noqa: E402

pytestmark = pytest.mark.skipif(
    sys.platform != "win32" or shutil.which("powershell.exe") is None,
    reason="the installer is a Windows PowerShell script",
)

COMMIT = "425056d0000000000000000000000000000000aa"
REAL_FILES = [
    "Install-Ledger.ps1",
    "scripts/Ledger-Common.ps1",
    "widget/Install-WidgetShortcut.ps1",
    "widget/Start-Widget.vbs",
]
DUMMY_FILES = [
    "web/dist/index.html",
    "widget/dist/main/index.js",
    "widget/package.json",
    "widget/package-lock.json",
    "widget/assets/tray.png",
    "widget/scripts/copy-static.mjs",
    "widget/Start-Widget.ps1",
    "widget/Uninstall-WidgetShortcut.ps1",
    "widget/workouts/README.md",
    "api/app/main.py",
    "api/backup_history.py",
    "api/requirements.txt",
    "api/pyproject.toml",
    "gateway/docker-compose.yml",
    "Start-Ledger.ps1",
    "Stop-Ledger.ps1",
    ".env.example",
]
NO_EXTRAS = ("-Shortcut", "no", "-ChimeHooks", "no", "-ToastHooks", "no", "-RelayHook", "no", "-HandoverCommand", "no", "-BackupTask", "no")

STUBS = """
$log = '{log}'
function Get-StubVersion([string]$Current) {{ (Get-Content -LiteralPath "$Current\\ledger-release.json" -Raw | ConvertFrom-Json).version }}
function Invoke-StableStop {{ param([string]$Current) Add-Content -LiteralPath $log -Value "stop $(Get-StubVersion $Current)" }}
function Invoke-StableStart {{ param([string]$Current) Add-Content -LiteralPath $log -Value "start $(Get-StubVersion $Current)"; return $true }}
function Invoke-InstallerDependencyRepair {{
    param([string]$RepoRoot, [string[]]$Component)
    Add-Content -LiteralPath $log -Value "repair $(Split-Path $RepoRoot -Leaf) $($Component -join ',')"
    if (Test-Path -LiteralPath '{fail_flag}') {{ throw 'pip install failed (stub)' }}
    # A stand-in interpreter, so the backup task's installer finds a venv.
    $scripts = Join-Path $RepoRoot 'api\\.venv\\Scripts'
    New-Item -ItemType Directory -Force -Path $scripts | Out-Null
    Set-Content -LiteralPath (Join-Path $scripts 'python.exe') -Value ''
}}
function Get-CheckoutBackendPorts {{ if (Test-Path -LiteralPath '{ports_file}') {{ return @(Get-Content -LiteralPath '{ports_file}' | ForEach-Object {{ [int]$_ }}) }}; return @() }}
function Read-ImportSource {{ return '' }}
"""


@pytest.fixture(scope="module")
def mock_repo(tmp_path_factory) -> Path:
    root = tmp_path_factory.mktemp("mock-repo")
    for relative in REAL_FILES:
        target = root / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / relative, target)
    for relative in DUMMY_FILES:
        target = root / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(f"content of {relative}\n", encoding="utf-8")
    shutil.copytree(ROOT / "hooks", root / "hooks", ignore=shutil.ignore_patterns("tests", "node_modules", "__pycache__", ".git"))
    return root


@pytest.fixture(scope="module")
def packages(mock_repo, tmp_path_factory):
    """Builds `ledger-<version>.zip` (and its staging folder) on first use and remembers it."""
    out = tmp_path_factory.mktemp("packages")
    built: dict[str, Path] = {}

    def package(version: str) -> Path:
        if version not in built:
            built[version] = build_release.build(mock_repo, version, COMMIT, out)
        return built[version]

    return package


class Box:
    """One stable home, one set of throwaway extras targets, and the stubs' log."""

    def __init__(self, base: Path):
        self.base = base
        self.stable_home = base / "stable-home"
        self.home = base / "home"
        self.desktop = base / "Desktop"
        self.startup = base / "Startup"
        self.task_name = f"Ledger Test Backup {uuid.uuid4().hex[:8]}"
        self.log = base / "stub.log"
        self.fail_flag = base / "repair-fails"
        self.ports_file = base / "checkout-ports.txt"
        for folder in (self.home / ".claude", self.desktop, self.startup):
            folder.mkdir(parents=True)
        self.stubs = base / "stubs.ps1"
        self.stubs.write_text(
            STUBS.format(log=self.log, fail_flag=self.fail_flag, ports_file=self.ports_file), encoding="utf-8"
        )

    def run(self, *switches: str, installer: Path = INSTALLER, expect: int | None = 0) -> subprocess.CompletedProcess:
        result = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", str(installer),
             "-StubsFile", str(self.stubs), "-DesktopPath", str(self.desktop), "-StartupPath", str(self.startup),
             "-TaskName", self.task_name, *switches],
            env={**os.environ, "USERPROFILE": str(self.home), "LEDGER_STABLE_HOME": str(self.stable_home)},
            # With a throwaway USERPROFILE, PowerShell's module cache falls back to a path relative to the
            # working directory; run in the sandbox so nothing lands in the repo.
            cwd=self.base, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=300, check=False,
        )
        if expect is not None:
            assert result.returncode == expect, result.stdout + result.stderr
        return result

    def install(self, zip_path: Path, *switches: str, expect: int | None = 0) -> subprocess.CompletedProcess:
        return self.run("-Release", str(zip_path), *NO_EXTRAS, *switches, expect=expect)

    def add_stubs(self, text: str) -> None:
        """Appends stubs that override the defaults, which are defined earlier in the same file."""
        with self.stubs.open("a", encoding="utf-8") as handle:
            handle.write(text)

    def with_console(self, extras_only: bool) -> None:
        """Pretends a console is there and answers the extras-or-rebuild question, logging that it was asked.
        Autostart and the lineage hook must then be answered by the test, or the checklist would show."""
        self.add_stubs(
            "function Test-InteractiveConsole { return $true }\n"
            f"function Read-ExtrasOrRebuild {{ param([string]$Version) Add-Content -LiteralPath $log -Value 'asked'; return ${str(extras_only).lower()} }}\n"
        )

    @property
    def app(self) -> Path:
        return self.stable_home / "app"

    def current_version(self) -> str:
        return json.loads((self.app / "current" / "ledger-release.json").read_text(encoding="utf-8"))["version"]

    def versions(self) -> list[str]:
        return sorted(p.name for p in self.app.iterdir() if p.is_dir() and p.name != "current")

    def previous(self) -> str | None:
        file = self.app / "previous.txt"
        return file.read_text(encoding="ascii").strip() if file.exists() else None

    def log_lines(self) -> list[str]:
        return self.log.read_text(encoding="utf-8").splitlines() if self.log.exists() else []

    def ps(self, snippet: str) -> str:
        result = subprocess.run(
            ["powershell.exe", "-NoProfile", "-Command", snippet], capture_output=True, text=True, timeout=60, check=False
        )
        assert result.returncode == 0, result.stdout + result.stderr
        return result.stdout.strip()

    def remove_task(self) -> None:
        script = f"Unregister-ScheduledTask -TaskName '{self.task_name}' -Confirm:$false -ErrorAction SilentlyContinue"
        subprocess.run(["powershell.exe", "-NoProfile", "-Command", script], capture_output=True, timeout=60, check=False)


@pytest.fixture
def box(tmp_path):
    sandbox = Box(tmp_path)
    yield sandbox
    sandbox.remove_task()
    current = sandbox.app / "current"
    if os.path.lexists(current):
        os.rmdir(current)  # removes the junction only, never what it points at


def make_checkout(base: Path, marker: str = "one") -> Path:
    """A mock checkout holding the state an import copies."""
    checkout = base / "checkout"
    (checkout / "api" / ".ledger" / "terminals").mkdir(parents=True)
    (checkout / "api" / ".history").mkdir(parents=True)
    (checkout / "api" / ".ledger" / "ledger.db").write_text(f"ledger {marker}", encoding="utf-8")
    (checkout / "api" / ".ledger" / "settings.json").write_text(f'{{"marker": "{marker}"}}', encoding="utf-8")
    (checkout / "api" / ".ledger" / "terminals" / "a.settings.json").write_text("{}", encoding="utf-8")
    (checkout / "api" / ".ledger" / "terminal-host.json").write_text('{"pid": 1}', encoding="utf-8")
    (checkout / "api" / ".ledger" / "terminal-host.log").write_text("host output", encoding="utf-8")
    (checkout / "api" / ".ledger" / "terminal-host.log.1").write_text("older host output", encoding="utf-8")
    (checkout / "api" / ".history" / "history.db").write_text(f"history {marker}", encoding="utf-8")
    return checkout


def snapshot(folder: Path) -> dict[str, str]:
    return {str(p.relative_to(folder)): p.read_text(encoding="utf-8") for p in sorted(folder.rglob("*")) if p.is_file()}


# --- 8.1 install ---------------------------------------------------------------------------------


def test_a_fresh_install_from_a_zip_makes_the_version_current_and_starts_it(box, packages):
    output = box.install(packages("1.0.0")).stdout

    assert box.current_version() == "1.0.0"
    assert (box.app / "1.0.0" / "Install-Ledger.ps1").is_file()
    assert box.log_lines() == ["repair 1.0.0 api,widget", "start 1.0.0"]
    assert box.previous() is None
    assert "Version 1.0.0 is current" in output


def test_an_install_from_an_extracted_folder_works_like_one_from_the_zip(box, packages, tmp_path):
    folder = tmp_path / "extracted-folder"
    with zipfile.ZipFile(packages("1.0.0")) as archive:
        archive.extractall(folder)

    box.run("-Release", str(folder), *NO_EXTRAS)

    assert box.current_version() == "1.0.0"


def test_running_the_installer_of_an_extracted_package_installs_that_package(box, packages, tmp_path):
    folder = tmp_path / "extracted"
    with zipfile.ZipFile(packages("1.0.0")) as archive:
        archive.extractall(folder)

    box.run(*NO_EXTRAS, installer=folder / "Install-Ledger.ps1")

    assert box.current_version() == "1.0.0"
    assert box.log_lines() == ["repair 1.0.0 api,widget", "start 1.0.0"]


def test_a_package_without_a_manifest_changes_nothing_and_fails(box, packages, tmp_path):
    broken = tmp_path / "no-manifest.zip"
    with zipfile.ZipFile(packages("1.0.0")) as source, zipfile.ZipFile(broken, "w") as target:
        for item in source.infolist():
            if item.filename != "ledger-release.json":
                target.writestr(item, source.read(item))

    result = box.install(broken, expect=1)

    assert "ledger-release.json" in result.stdout
    assert not box.stable_home.exists() or not box.app.exists()
    assert box.log_lines() == []


@pytest.mark.parametrize("version", ["..", "a/b", "current", "1.0.", ""])
def test_a_manifest_version_that_is_unsafe_as_a_folder_name_is_refused(box, tmp_path, version):
    package = tmp_path / "bad-version.zip"
    with zipfile.ZipFile(package, "w") as archive:
        archive.writestr("ledger-release.json", json.dumps({"version": version}))

    result = box.install(package, expect=1)

    assert "ERROR" in result.stdout
    assert not box.app.exists()


def test_a_repair_failure_keeps_the_old_current_and_restarts_it(box, packages):
    box.install(packages("1.0.0"))
    box.log.unlink()
    box.fail_flag.write_text("x", encoding="utf-8")

    result = box.install(packages("1.1.0"), expect=1)

    assert "pip install failed (stub)" in result.stdout
    assert box.current_version() == "1.0.0"
    assert box.versions() == ["1.0.0"]
    assert box.log_lines() == ["stop 1.0.0", "repair 1.1.0 api,widget", "start 1.0.0"]


def test_a_repair_failure_on_a_first_install_leaves_no_stable_copy(box, packages):
    box.fail_flag.write_text("x", encoding="utf-8")

    box.install(packages("1.0.0"), expect=1)

    assert box.versions() == []
    assert not (box.app / "current").exists()


# --- 8.2 keep the previous version, prune older, rebuild in place, roll back ---------------------


def test_an_upgrade_stops_the_old_copy_switches_and_keeps_the_old_version(box, packages):
    box.install(packages("1.0.0"))
    box.log.unlink()

    box.install(packages("1.1.0"))

    assert box.current_version() == "1.1.0"
    assert box.versions() == ["1.0.0", "1.1.0"]
    assert box.previous() == "1.0.0"
    assert box.log_lines() == ["stop 1.0.0", "repair 1.1.0 api,widget", "start 1.1.0"]


def test_a_second_upgrade_deletes_the_version_before_the_previous_one(box, packages):
    for version in ("1.0.0", "1.1.0", "1.2.0"):
        box.install(packages(version))

    assert box.versions() == ["1.1.0", "1.2.0"]
    assert box.previous() == "1.1.0"
    assert box.current_version() == "1.2.0"


def test_reinstalling_the_current_version_rebuilds_it_in_place_and_keeps_the_previous(box, packages):
    box.install(packages("1.0.0"))
    box.install(packages("1.1.0"))
    stray = box.app / "1.1.0" / "stray.txt"
    stray.write_text("left over", encoding="utf-8")

    box.install(packages("1.1.0"))

    assert not stray.exists()
    assert box.current_version() == "1.1.0"
    assert box.versions() == ["1.0.0", "1.1.0"]
    assert box.previous() == "1.0.0"


def test_reinstalling_the_only_version_leaves_no_previous(box, packages):
    box.install(packages("1.0.0"))

    box.install(packages("1.0.0"))

    assert box.versions() == ["1.0.0"]
    assert box.previous() is None
    assert box.current_version() == "1.0.0"


def test_a_failed_in_place_rebuild_goes_back_to_the_previous_version(box, packages):
    box.install(packages("1.0.0"))
    box.install(packages("1.1.0"))
    box.log.unlink()
    box.fail_flag.write_text("x", encoding="utf-8")

    result = box.install(packages("1.1.0"), expect=1)

    assert "1.0.0 is current again" in result.stdout
    assert box.current_version() == "1.0.0"
    assert box.versions() == ["1.0.0"]
    assert box.previous() is None
    assert box.log_lines()[-1] == "start 1.0.0"


def test_a_rollback_swaps_to_the_kept_version_and_a_second_one_goes_forward_again(box, packages):
    box.install(packages("1.0.0"))
    box.install(packages("1.1.0"))
    box.log.unlink()

    box.run("-Rollback")

    assert box.current_version() == "1.0.0"
    assert box.previous() == "1.1.0"
    assert box.versions() == ["1.0.0", "1.1.0"]
    assert box.log_lines() == ["stop 1.1.0", "start 1.0.0"]

    box.run("-Rollback")

    assert box.current_version() == "1.1.0"
    assert box.previous() == "1.0.0"


def test_a_rollback_with_one_version_says_so_and_changes_nothing(box, packages):
    box.install(packages("1.0.0"))
    box.log.unlink()

    result = box.run("-Rollback", expect=1)

    assert "no previous version" in result.stdout
    assert box.current_version() == "1.0.0"
    assert box.versions() == ["1.0.0"]
    assert box.log_lines() == []


def test_a_rollback_with_nothing_installed_creates_nothing(box):
    result = box.run("-Rollback", expect=1)

    assert "nothing to roll back" in result.stdout
    assert not box.app.exists()
    assert box.log_lines() == []


# --- the same version: extras only, or rebuild ---------------------------------------------------

ANSWERED = ("-Autostart", "no", "-LineageHook", "no")


def install_with_marker(box, packages, version: str = "1.0.0") -> Path:
    """Installs a version, drops a marker file in its folder (a rebuild deletes it) and clears the log."""
    box.install(packages(version))
    marker = box.app / version / "marker.txt"
    marker.write_text("left by the test", encoding="utf-8")
    box.log.unlink()
    return marker


def test_a_console_answer_of_extras_only_leaves_the_app_untouched(box, packages):
    marker = install_with_marker(box, packages)
    box.with_console(extras_only=True)

    output = box.install(packages("1.0.0"), *ANSWERED).stdout

    assert marker.is_file()
    assert box.log_lines() == ["asked"]
    assert "only the extras will be changed" in output
    assert "Installing version" not in output
    assert "Done. The stable copy runs from" in output


def test_a_console_answer_of_rebuild_rebuilds_the_version(box, packages):
    marker = install_with_marker(box, packages)
    box.with_console(extras_only=False)

    box.install(packages("1.0.0"), *ANSWERED)

    assert not marker.exists()
    assert box.log_lines() == ["asked", "stop 1.0.0", "repair 1.0.0 api,widget", "start 1.0.0"]


def test_extras_only_changes_the_extras_through_the_current_junction(box, packages):
    install_with_marker(box, packages)

    box.run("-Release", str(packages("1.0.0")), "-ExtrasOnly", "-Shortcut", "yes", "-Autostart", "no", "-ChimeHooks", "no",
            "-ToastHooks", "no", "-RelayHook", "no", "-LineageHook", "no", "-BackupTask", "no")

    assert shortcut_arguments(box, box.desktop) == f'"{box.app / "current"}\\widget\\Start-Widget.vbs"'
    assert not any(line.startswith(("stop", "start")) for line in box.log_lines())


def test_the_extras_only_switch_answers_without_a_console_and_without_asking(box, packages):
    marker = install_with_marker(box, packages)
    box.with_console(extras_only=False)
    box.add_stubs("function Test-InteractiveConsole { return $false }\n")

    box.install(packages("1.0.0"), "-ExtrasOnly")

    assert marker.is_file()
    assert box.log_lines() == []


def test_a_different_version_installs_as_before_without_asking(box, packages):
    install_with_marker(box, packages)
    box.with_console(extras_only=True)

    box.install(packages("1.1.0"), *ANSWERED)

    assert box.current_version() == "1.1.0"
    assert box.log_lines() == ["stop 1.0.0", "repair 1.1.0 api,widget", "start 1.1.0"]


def test_the_extras_only_switch_is_ignored_with_a_line_when_the_version_differs(box, packages):
    install_with_marker(box, packages)

    output = box.install(packages("1.1.0"), "-ExtrasOnly").stdout

    assert "-ExtrasOnly ignored" in output
    assert box.current_version() == "1.1.0"
    assert box.log_lines() == ["stop 1.0.0", "repair 1.1.0 api,widget", "start 1.1.0"]


def test_the_extras_only_switch_is_ignored_with_a_line_when_nothing_is_installed(box, packages):
    output = box.install(packages("1.0.0"), "-ExtrasOnly").stdout

    assert "-ExtrasOnly ignored: there is no stable copy" in output
    assert box.current_version() == "1.0.0"
    assert box.log_lines() == ["repair 1.0.0 api,widget", "start 1.0.0"]


def test_without_a_console_the_same_version_is_rebuilt_without_asking(box, packages):
    marker = install_with_marker(box, packages)
    box.add_stubs("function Read-ExtrasOrRebuild { param([string]$Version) Add-Content -LiteralPath $log -Value 'asked'; return $true }\n")

    box.install(packages("1.0.0"))

    assert not marker.exists()
    assert box.log_lines() == ["stop 1.0.0", "repair 1.0.0 api,widget", "start 1.0.0"]


def test_yes_rebuilds_the_same_version_without_asking(box, packages):
    marker = install_with_marker(box, packages)
    box.with_console(extras_only=True)

    box.install(packages("1.0.0"), "-Yes", *ANSWERED)

    assert not marker.exists()
    assert box.log_lines() == ["stop 1.0.0", "repair 1.0.0 api,widget", "start 1.0.0"]


# --- 8.3 data import -----------------------------------------------------------------------------


def test_the_first_install_copies_the_checkouts_data_and_leaves_the_checkout_unchanged(box, packages):
    checkout = make_checkout(box.base)
    before = snapshot(checkout)

    output = box.install(packages("1.0.0"), "-ImportDataFrom", str(checkout)).stdout

    data = box.stable_home / "data"
    assert (data / ".ledger" / "ledger.db").read_text(encoding="utf-8") == "ledger one"
    assert (data / ".ledger" / "settings.json").is_file()
    assert (data / ".ledger" / "terminals" / "a.settings.json").is_file()
    assert (data / ".history" / "history.db").read_text(encoding="utf-8") == "history one"
    assert not (data / ".ledger" / "terminal-host.json").exists()
    assert not (data / ".ledger" / "terminal-host.log").exists()
    assert not (data / ".ledger" / "terminal-host.log.1").exists()
    assert snapshot(checkout) == before
    assert "the originals are unchanged" in output


def test_a_second_run_offers_nothing_and_leaves_the_imported_data_alone(box, packages):
    box.install(packages("1.0.0"), "-ImportDataFrom", str(make_checkout(box.base)))
    (box.base / "other-place").mkdir()
    other = make_checkout(box.base / "other-place", marker="two")

    output = box.install(packages("1.0.0"), "-ImportDataFrom", str(other)).stdout

    assert "Copied" not in output
    assert (box.stable_home / "data" / ".ledger" / "ledger.db").read_text(encoding="utf-8") == "ledger one"


def test_a_data_folder_that_holds_data_is_never_touched(box, packages):
    existing = box.stable_home / "data" / ".history"
    existing.mkdir(parents=True)
    (existing / "history.db").write_text("mine", encoding="utf-8")

    box.install(packages("1.0.0"), "-ImportDataFrom", str(make_checkout(box.base)))

    assert snapshot(box.stable_home / "data") == {str(Path(".history") / "history.db"): "mine"}


def test_without_a_console_nothing_is_imported_unless_the_source_is_named(box, packages):
    box.install(packages("1.0.0"))

    assert not (box.stable_home / "data").exists()


def test_yes_does_not_import_without_a_named_source(box, packages):
    box.install(packages("1.0.0"), "-Yes")

    assert not (box.stable_home / "data" / ".ledger").exists()


def test_a_named_source_without_state_imports_nothing_and_says_so(box, packages):
    empty = box.base / "empty-checkout"
    (empty / "api").mkdir(parents=True)

    output = box.install(packages("1.0.0"), "-ImportDataFrom", str(empty)).stdout

    assert "Nothing to import" in output
    assert not (box.stable_home / "data" / ".ledger").exists()


# --- 8.4 extras through app\current --------------------------------------------------------------


def shortcut_arguments(box, folder: Path) -> str:
    return box.ps(f"(New-Object -ComObject WScript.Shell).CreateShortcut('{folder / 'Ledger Widget.lnk'}').Arguments")


def task_action(box, field: str) -> str:
    return box.ps(f"(Get-ScheduledTask -TaskName '{box.task_name}').Actions[0].{field}")


def test_the_extras_of_an_install_point_through_the_current_junction(box, packages):
    box.stable_home.mkdir(parents=True)
    (box.stable_home / ".env").write_text("BACKEND_PORT=8505\n", encoding="utf-8")
    current = box.app / "current"

    box.run("-Release", str(packages("1.0.0")), "-Shortcut", "yes", "-Autostart", "yes", "-ChimeHooks", "no",
            "-ToastHooks", "no", "-RelayHook", "yes", "-BackupTask", "yes")

    assert shortcut_arguments(box, box.desktop) == f'"{current}\\widget\\Start-Widget.vbs"'
    assert shortcut_arguments(box, box.startup) == f'"{current}\\widget\\Start-Widget.vbs"'
    assert task_action(box, "WorkingDirectory") == f"{current}\\api"
    assert task_action(box, "Execute").startswith(f"{current}\\api\\.venv\\Scripts\\")
    settings = json.loads((box.home / ".claude" / "settings.json").read_text(encoding="utf-8-sig"))
    assert "-Port 8505" in settings["hooks"]["PermissionRequest"][0]["hooks"][0]["command"]


def test_an_upgrade_leaves_the_shortcut_pointing_at_current_which_now_runs_the_new_version(box, packages):
    box.run("-Release", str(packages("1.0.0")), "-Shortcut", "yes", "-Autostart", "no", "-ChimeHooks", "no",
            "-ToastHooks", "no", "-RelayHook", "no", "-BackupTask", "no")
    before = shortcut_arguments(box, box.desktop)

    box.install(packages("1.1.0"))

    assert shortcut_arguments(box, box.desktop) == before
    assert "\\app\\current\\" in before
    assert box.current_version() == "1.1.0"
    assert (box.app / "current" / "widget" / "Start-Widget.vbs").is_file()


def test_a_checkout_hands_the_extras_to_the_stable_copy_with_stables_port(box, packages):
    box.stable_home.mkdir(parents=True)
    (box.stable_home / ".env").write_text("BACKEND_PORT=8505\n", encoding="utf-8")
    box.install(packages("1.0.0"))
    box.log.unlink()

    output = box.run("-Shortcut", "yes", "-Autostart", "no", "-ChimeHooks", "no", "-ToastHooks", "no",
                     "-RelayHook", "yes", "-BackupTask", "yes").stdout

    current = box.app / "current"
    assert "its installer sets up the extras for it" in output
    assert "Installing version" not in output
    assert shortcut_arguments(box, box.desktop) == f'"{current}\\widget\\Start-Widget.vbs"'
    assert task_action(box, "WorkingDirectory") == f"{current}\\api"
    settings = json.loads((box.home / ".claude" / "settings.json").read_text(encoding="utf-8-sig"))
    assert "-Port 8505" in settings["hooks"]["PermissionRequest"][0]["hooks"][0]["command"]
    assert not any(line.startswith(("stop", "start")) for line in box.log_lines())


def test_running_the_installer_from_the_stable_copy_sets_up_extras_without_installing(box, packages):
    box.install(packages("1.0.0"))
    box.log.unlink()

    output = box.run("-Shortcut", "yes", "-Autostart", "no", "-ChimeHooks", "no", "-ToastHooks", "no",
                     "-RelayHook", "no", "-BackupTask", "no", installer=box.app / "current" / "Install-Ledger.ps1").stdout

    assert "Installing version" not in output
    assert box.log_lines() == ["repair current api,widget"]
    assert "\\app\\current\\" in shortcut_arguments(box, box.desktop)


# --- 8.5 warning about a backend from a checkout -------------------------------------------------


def test_an_install_warns_when_a_checkout_backend_holds_a_stable_port_and_still_installs(box, packages):
    box.ports_file.write_text("8503\n", encoding="utf-8")

    output = box.install(packages("1.0.0")).stdout

    assert "started from a checkout is running on port 8503" in output
    assert output.index("WARNING: a backend started from a checkout") < output.index("Installing version")
    assert box.current_version() == "1.0.0"


def test_an_install_says_nothing_when_no_checkout_backend_holds_a_stable_port(box, packages):
    assert "started from a checkout" not in box.install(packages("1.0.0")).stdout


def test_the_package_holds_the_handover_command_and_installs_it_from_the_current_version(box, packages):
    skill = box.home / ".claude" / "skills" / "handover" / "SKILL.md"

    box.run("-Release", str(packages("1.0.0")), "-Shortcut", "no", "-Autostart", "no", "-ChimeHooks", "no", "-ToastHooks", "no",
            "-RelayHook", "no", "-LineageHook", "no", "-HandoverCommand", "yes", "-BackupTask", "no")

    packaged = box.app / "current" / "hooks" / "ledgerSkills" / "handover" / "SKILL.md"
    assert skill.read_bytes() == packaged.read_bytes()
