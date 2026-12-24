"""Install-Ledger.ps1, run for real against a sandbox.

Everything it touches is redirected: USERPROFILE is a throwaway folder (so the real settings.json is
never read or written), the shortcuts go to throwaway folders, and the backup task has a unique name
that is removed afterwards. The toast hooks are never accepted here, because they also write the real
claudecode:// protocol handler under HKCU. Stdin is closed, so a question that was asked instead of
pre-answered would show up as a skip, never a hang. The checklist is driven through the installer's
test-only -StubsFile: the stubs pretend a console is there and feed the real checklist a scripted list of
keys, and answer the removal question.
"""

import json
import os
import shutil
import subprocess
import sys
import uuid
from pathlib import Path

import pytest

from fake_release import make_release, stable_home  # noqa: F401  (stable_home is a fixture)

ROOT =Path(__file__).resolve().parents[2]
INSTALLER = ROOT / "Install-Ledger.ps1"
SHORTCUT = "Ledger Widget.lnk"
BACKEND_PORT = "8511"
CHIME_SCRIPT = "Play-ClaudeChime.ps1"

pytestmark = pytest.mark.skipif(
    sys.platform != "win32"
    or shutil.which("powershell.exe") is None
    or not (ROOT / "api" / ".venv" / "Scripts" / "python.exe").is_file(),
    reason="the installer is a Windows PowerShell script and the backup task needs the api venv",
)

NOTHING = (
    "-Shortcut", "no", "-ChimeHooks", "no", "-ToastHooks", "no", "-RelayHook", "no", "-LineageHook", "no",
    "-HandoverCommand", "no", "-BackupTask", "no",
)
LINEAGE_SCRIPT = "Register-SessionLineage.ps1"
# What a stable copy needs for the extras: its installer, the helpers it dot-sources and the hook scripts.
STABLE_COPY_FILES = [
    "Install-Ledger.ps1",
    "scripts/Ledger-Common.ps1",
    "hooks/Install-ClaudeHooks.ps1",
    f"hooks/ledgerScripts/{LINEAGE_SCRIPT}",
]


CHECKLIST_STUBS = """
function Test-InteractiveConsole {{ return $true }}
function Read-YesNo {{ param([string]$Question) Write-Host "QUESTION: $Question"; return {confirm} }}
$script:realChecklist = ${{function:Read-ExtraSelection}}
$script:pressed = New-Object System.Collections.Queue
foreach ($name in '{keys}'.Split(',')) {{ $script:pressed.Enqueue($name) }}
function Read-ExtraSelection {{
    param($State, [int]$AppPort, [string[]]$Ticked)
    & $script:realChecklist -State $State -AppPort $AppPort -Ticked $Ticked -Redraw $false `
        -ReadKey {{ [PSCustomObject]@{{ Key = $script:pressed.Dequeue() }} }}
}}
"""
# Row order on the checklist, as the number of Down presses from the first row.
ROW = {"shortcut": 0, "autostart": 1, "chime": 2, "toast": 3, "relay": 4, "lineage": 5, "handover": 6, "backup": 7}
SWITCH_OF = {
    "shortcut": "-Shortcut", "autostart": "-Autostart", "chime": "-ChimeHooks", "toast": "-ToastHooks",
    "relay": "-RelayHook", "lineage": "-LineageHook",
    "handover": "-HandoverCommand", "backup": "-BackupTask",
}


def no_except(*asked: str) -> tuple[str, ...]:
    """Answer 'no' on every switch but the ones left at ask, which go to the checklist."""
    return tuple(part for key, switch in SWITCH_OF.items() if key not in asked for part in (switch, "no"))


def toggle(row: str) -> list[str]:
    """Keys that move from the first row to `row` and tick or untick it."""
    return ["DownArrow"] * ROW[row] + ["Spacebar"] + ["UpArrow"] * ROW[row]


class Sandbox:
    def __init__(self, base: Path):
        self.base = base
        self.home = base / "home"
        self.desktop = base / "Desktop"
        self.startup = base / "Startup"
        self.task_name = f"Ledger Test Backup {uuid.uuid4().hex[:8]}"
        for folder in (self.home / ".claude", self.desktop, self.startup):
            folder.mkdir(parents=True)

    def run_unchecked(self, *switches: str, port: str = BACKEND_PORT) -> subprocess.CompletedProcess:
        return subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", str(INSTALLER),
             "-DesktopPath", str(self.desktop), "-StartupPath", str(self.startup),
             "-TaskName", self.task_name, "-BackendPort", port, *switches],
            env={**os.environ, "USERPROFILE": str(self.home)},
            # With a throwaway USERPROFILE, PowerShell's module cache falls back to a path relative to the
            # working directory; run in the sandbox so nothing lands in the repo.
            cwd=self.home.parent, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=300, check=False,
        )

    def run(self, *switches: str, port: str = BACKEND_PORT) -> str:
        result = self.run_unchecked(*switches, port=port)
        assert result.returncode == 0, result.stdout + result.stderr
        return result.stdout

    def stubs(self, text: str) -> tuple[str, str]:
        """The -StubsFile switch for a stubs script written under the sandbox."""
        path = self.base / f"stubs-{uuid.uuid4().hex[:6]}.ps1"
        path.write_text(text, encoding="ascii")
        return ("-StubsFile", str(path))

    def checklist(self, *keys: str, confirm: bool = True) -> tuple[str, str]:
        """Pretend a console is there, press `keys` on the real checklist and answer the removal question."""
        return self.stubs(CHECKLIST_STUBS.format(keys=",".join(keys), confirm="$true" if confirm else "$false"))

    def task_count(self) -> int:
        script = f"@(Get-ScheduledTask -TaskName '{self.task_name}' -ErrorAction SilentlyContinue).Count"
        result = subprocess.run(["powershell.exe", "-NoProfile", "-Command", script], capture_output=True, text=True, timeout=60, check=False)
        return int(result.stdout.strip())

    def remove_task(self) -> None:
        script = f"Unregister-ScheduledTask -TaskName '{self.task_name}' -Confirm:$false -ErrorAction SilentlyContinue"
        subprocess.run(["powershell.exe", "-NoProfile", "-Command", script], capture_output=True, timeout=60, check=False)

    @property
    def settings_path(self) -> Path:
        return self.home / ".claude" / "settings.json"

    def relay_entries(self) -> list:
        return json.loads(self.settings_path.read_text(encoding="utf-8-sig"))["hooks"]["PermissionRequest"]


@pytest.fixture
def sandbox(tmp_path):
    box = Sandbox(tmp_path)
    yield box
    box.remove_task()


def test_declining_everything_installs_nothing(sandbox):
    output = sandbox.run(*NOTHING)

    assert list(sandbox.desktop.iterdir()) == []
    assert list(sandbox.startup.iterdir()) == []
    assert not sandbox.settings_path.exists()
    assert sandbox.task_count() == 0
    assert output.count("skipped") == 8


def test_accepting_some_extras_installs_only_those(sandbox):
    sandbox.run("-Shortcut", "yes", "-Autostart", "no", "-ToastHooks", "no", "-RelayHook", "no", "-BackupTask", "yes")

    assert (sandbox.desktop / SHORTCUT).is_file()
    assert list(sandbox.startup.iterdir()) == []
    assert not sandbox.settings_path.exists()
    assert sandbox.task_count() == 1


def test_the_checklist_shows_every_extra_and_what_ticking_it_does(sandbox):
    output = sandbox.run(*sandbox.checklist("Escape"))

    assert "== Widget" in output and "== Claude Code hooks" in output
    assert "[ ] Toast hooks" in output
    assert "What it does:" in output
    assert "Cancelled" in output
    assert list(sandbox.desktop.iterdir()) == []
    assert not sandbox.settings_path.exists()


def test_the_checklist_picks_are_the_extras_that_get_installed(sandbox):
    picks = [*toggle("shortcut"), *["DownArrow"] * ROW["backup"], "Spacebar", "Enter"]

    output = sandbox.run(*sandbox.checklist(*picks), "-ToastHooks", "no")

    assert (sandbox.desktop / SHORTCUT).is_file()
    assert sandbox.task_count() == 1
    assert list(sandbox.startup.iterdir()) == []
    assert not sandbox.settings_path.exists()
    assert "widget shortcut      installed" in output
    assert "history backup task  installed" in output
    assert "Will install: shortcut, backup" in output


def test_the_checklist_is_skipped_when_every_extra_is_answered(sandbox):
    output = sandbox.run(*sandbox.checklist("Enter"), *NOTHING, "-Autostart", "no")

    assert "Up/Down move" not in output


def test_escape_installs_nothing_for_the_checklists_rows_but_switches_still_run(sandbox):
    output = sandbox.run(*sandbox.checklist("Escape"), *no_except("relay", "chime"), "-ChimeHooks", "yes")

    assert len(chime_commands(sandbox, "Stop")) == 1
    assert "PermissionRequest" not in json.loads(sandbox.settings_path.read_text(encoding="utf-8-sig"))["hooks"]
    assert "relay hook           skipped" in output


def test_autostart_is_its_own_row_and_needs_no_desktop_shortcut(sandbox):
    output = sandbox.run("-Shortcut", "no", "-Autostart", "yes", "-ToastHooks", "no", "-RelayHook", "no", "-BackupTask", "no")

    assert list(sandbox.desktop.iterdir()) == []
    assert (sandbox.startup / SHORTCUT).is_file()
    assert "sign-in autostart    installed" in output
    assert "Checking dependencies (api, widget)" in output


def test_autostart_adds_the_sign_in_shortcut_beside_the_desktop_one(sandbox):
    sandbox.run("-Shortcut", "yes", "-Autostart", "yes", "-ToastHooks", "no", "-RelayHook", "no", "-BackupTask", "no")

    assert (sandbox.desktop / SHORTCUT).is_file()
    assert (sandbox.startup / SHORTCUT).is_file()


def test_relay_hook_goes_into_settings_with_the_chosen_port(sandbox):
    sandbox.run("-Shortcut", "no", "-ToastHooks", "no", "-RelayHook", "yes", "-BackupTask", "no")

    entries = sandbox.relay_entries()
    assert len(entries) == 1
    assert f"-Port {BACKEND_PORT}" in entries[0]["hooks"][0]["command"]


def test_without_a_console_extras_that_were_not_pre_answered_are_skipped(sandbox):
    output = sandbox.run()

    assert list(sandbox.desktop.iterdir()) == []
    assert not sandbox.settings_path.exists()
    assert sandbox.task_count() == 0
    assert "No console to ask on" in output


def test_yes_accepts_every_extra_that_was_not_pre_answered(sandbox):
    sandbox.run("-Yes", "-ToastHooks", "no")

    assert len(chime_commands(sandbox, "Stop")) == 1
    assert (sandbox.desktop / SHORTCUT).is_file()
    assert (sandbox.startup / SHORTCUT).is_file()
    assert len(sandbox.relay_entries()) == 1
    assert sandbox.task_count() == 1


def test_a_second_run_duplicates_no_shortcut_hook_entry_or_task(sandbox):
    accept = ("-Yes", "-ToastHooks", "no")
    sandbox.run(*accept)
    first_settings = sandbox.settings_path.read_text(encoding="utf-8-sig")

    output = sandbox.run(*accept)

    assert "widget shortcut      reinstalled" in output
    assert "history backup task  reinstalled" in output
    assert [path.name for path in sandbox.desktop.iterdir()] == [SHORTCUT]
    assert [path.name for path in sandbox.startup.iterdir()] == [SHORTCUT]
    assert len(sandbox.relay_entries()) == 1
    assert sandbox.settings_path.read_text(encoding="utf-8-sig") == first_settings
    assert sandbox.task_count() == 1


def chime_commands(sandbox, event):
    hooks = json.loads(sandbox.settings_path.read_text(encoding="utf-8-sig"))["hooks"]
    return [hook["command"] for entry in hooks.get(event, []) for hook in entry["hooks"] if CHIME_SCRIPT in hook["command"]]


def test_accepting_only_the_chimes_installs_the_chime_entries_and_nothing_else(sandbox):
    output = sandbox.run("-Shortcut", "no", "-ChimeHooks", "yes", "-ToastHooks", "no", "-RelayHook", "no", "-BackupTask", "no")

    hooks = json.loads(sandbox.settings_path.read_text(encoding="utf-8-sig"))["hooks"]
    assert sorted(hooks) == ["Notification", "Stop"]
    assert len(chime_commands(sandbox, "Stop")) == 1
    assert len(chime_commands(sandbox, "Notification")) == 1
    assert (sandbox.home / ".claude" / "hooks" / "chimeScripts" / CHIME_SCRIPT).is_file()
    assert not (sandbox.home / ".claude" / "hooks" / "ledgerScripts").exists()
    assert "chime hooks          installed" in output
    assert list(sandbox.desktop.iterdir()) == []
    assert sandbox.task_count() == 0


def test_declining_the_chimes_leaves_settings_alone(sandbox):
    sandbox.run("-Shortcut", "no", "-ChimeHooks", "no", "-ToastHooks", "no", "-RelayHook", "yes", "-BackupTask", "no")

    hooks = json.loads(sandbox.settings_path.read_text(encoding="utf-8-sig"))["hooks"]
    assert list(hooks) == ["PermissionRequest"]
    assert not (sandbox.home / ".claude" / "hooks" / "chimeScripts").exists()


def test_a_second_chime_run_changes_nothing(sandbox):
    accept = ("-Shortcut", "no", "-ChimeHooks", "yes", "-ToastHooks", "no", "-RelayHook", "no", "-BackupTask", "no")
    sandbox.run(*accept)
    first_settings = sandbox.settings_path.read_text(encoding="utf-8-sig")

    sandbox.run(*accept)

    assert sandbox.settings_path.read_text(encoding="utf-8-sig") == first_settings
    assert len(chime_commands(sandbox, "Stop")) == 1
    assert len(chime_commands(sandbox, "Notification")) == 1


def test_an_installed_relay_hook_is_reinstalled_for_the_port_in_use(sandbox):
    sandbox.run("-Shortcut", "no", "-ToastHooks", "no", "-RelayHook", "yes", "-BackupTask", "no", port="8511")

    output = sandbox.run("-Shortcut", "no", "-ToastHooks", "no", "-RelayHook", "yes", "-BackupTask", "no", port="8522")

    assert "relay hook           reinstalled" in output
    entries = sandbox.relay_entries()
    assert len(entries) == 1
    assert "-Port 8522" in entries[0]["hooks"][0]["command"]


def test_the_checklist_marks_an_out_of_date_relay_hook_and_ticks_it(sandbox):
    sandbox.run(*no_except("relay"), "-RelayHook", "yes", port="8511")

    output = sandbox.run(*sandbox.checklist("Enter"), *no_except("relay"), port="8522")

    assert "needs update (port 8511, app uses 8522)" in output
    assert "[x] Relay hook" in output
    assert "-Port 8522" in sandbox.relay_entries()[0]["hooks"][0]["command"]


def test_a_relay_port_that_reads_back_wrong_fails_the_run(sandbox):
    stubs = sandbox.stubs("function Get-RelayHookPort { param($SettingsPath) return 9999 }")

    result = sandbox.run_unchecked(*stubs, *no_except("relay"), "-RelayHook", "yes", port="8511")

    assert result.returncode == 1, result.stdout + result.stderr
    assert "relay hook           failed" in result.stdout
    assert "holds port 9999" in result.stdout


def test_declining_the_relay_hook_leaves_it_alone_and_warns_when_its_port_is_out_of_date(sandbox):
    sandbox.run(*no_except("relay"), "-RelayHook", "yes", port="8511")
    before = sandbox.settings_path.read_text(encoding="utf-8-sig")

    output = sandbox.run(*NOTHING, "-Autostart", "no", port="8522")

    assert sandbox.settings_path.read_text(encoding="utf-8-sig") == before
    assert "installed for port 8511 but the app uses 8522" in output
    assert "relay hook           unchanged" in output


def test_declining_a_current_relay_hook_does_not_warn(sandbox):
    sandbox.run(*no_except("relay"), "-RelayHook", "yes", port="8511")

    output = sandbox.run(*NOTHING, "-Autostart", "no", port="8511")

    assert "WARNING" not in output


def test_a_relay_hook_installed_with_no_backend_running_says_so_without_failing(sandbox):
    output = sandbox.run(*no_except("relay"), "-RelayHook", "yes")

    assert f"no Ledger backend answers on port {BACKEND_PORT}" in output
    assert "relay hook           installed" in output


def chime_commands_or_none(sandbox):
    """The chime entries left in settings.json (none when the file has no hooks at all)."""
    hooks = json.loads(sandbox.settings_path.read_text(encoding="utf-8-sig")).get("hooks", {})
    return [h for event in hooks.values() for e in event for h in e["hooks"] if CHIME_SCRIPT in h["command"]]


def lineage_commands(sandbox):
    hooks = json.loads(sandbox.settings_path.read_text(encoding="utf-8-sig"))["hooks"]
    return [h["command"] for e in hooks.get("SessionStart", []) for h in e["hooks"] if LINEAGE_SCRIPT in h["command"]]


def test_accepting_only_the_lineage_hook_adds_one_session_start_entry_and_nothing_else(sandbox, monkeypatch):
    monkeypatch.delenv("LEDGER_DATA_DIR", raising=False)
    output = sandbox.run(*no_except("lineage"), "-LineageHook", "yes")

    hooks = json.loads(sandbox.settings_path.read_text(encoding="utf-8-sig"))["hooks"]
    assert list(hooks) == ["SessionStart"]
    (command,) = lineage_commands(sandbox)
    assert f'-LinksFile "{ROOT / "api" / ".history" / "session-links.jsonl"}"' in command  # this checkout's history
    assert (sandbox.home / ".claude" / "hooks" / "ledgerScripts" / LINEAGE_SCRIPT).is_file()
    assert "lineage hook         installed" in output
    assert list(sandbox.desktop.iterdir()) == []
    assert sandbox.task_count() == 0


def test_declining_the_lineage_hook_leaves_settings_alone(sandbox):
    output = sandbox.run(*NOTHING)

    assert not sandbox.settings_path.exists()
    assert not (sandbox.home / ".claude" / "hooks").exists()
    assert "lineage hook         skipped" in output
    assert "Installing: lineage hook" not in output


def test_a_second_lineage_run_changes_nothing(sandbox):
    accept = (*no_except("lineage"), "-LineageHook", "yes")
    sandbox.run(*accept)
    first_settings = sandbox.settings_path.read_text(encoding="utf-8-sig")

    sandbox.run(*accept)

    assert sandbox.settings_path.read_text(encoding="utf-8-sig") == first_settings
    assert len(lineage_commands(sandbox)) == 1


def test_with_a_stable_copy_the_lineage_hook_records_links_in_the_stable_copys_history_folder(
    sandbox, stable_home, monkeypatch
):
    monkeypatch.delenv("LEDGER_DATA_DIR", raising=False)
    make_release(stable_home, STABLE_COPY_FILES)

    output = sandbox.run(*no_except("lineage"), "-LineageHook", "yes")

    assert "its installer sets up the extras for it" in output  # the checkout handed over to the stable copy
    (command,) = lineage_commands(sandbox)
    assert f'-LinksFile "{stable_home / "data" / ".history" / "session-links.jsonl"}"' in command
    assert str(ROOT / "api") not in command
    # The script the hook runs is the user's own copy, put there by the stable copy's installer.
    assert (sandbox.home / ".claude" / "hooks" / "ledgerScripts" / LINEAGE_SCRIPT).is_file()


def test_accepting_the_shortcut_prepares_the_backend_and_widget_dependencies(sandbox):
    output = sandbox.run("-Shortcut", "yes", "-Autostart", "no", "-ToastHooks", "no", "-RelayHook", "no", "-BackupTask", "no")

    assert "Checking dependencies (api, widget)" in output


def test_accepting_only_the_backup_task_prepares_just_the_backend(sandbox):
    output = sandbox.run("-Shortcut", "no", "-ToastHooks", "no", "-RelayHook", "no", "-BackupTask", "yes")

    assert "Checking dependencies (api)" in output


def test_declining_everything_checks_no_dependencies(sandbox):
    assert "Checking dependencies" not in sandbox.run(*NOTHING)


def install_chime_and_lineage(sandbox):
    sandbox.run(*no_except("chime", "lineage"), "-ChimeHooks", "yes", "-LineageHook", "yes")


def test_unticking_one_hook_removes_it_and_leaves_the_others(sandbox):
    install_chime_and_lineage(sandbox)

    output = sandbox.run(*sandbox.checklist(*toggle("chime"), "Enter"), *no_except("chime"))

    assert "QUESTION: Remove them?" in output
    assert "  - chime hooks" in output
    assert "chime hooks          removed" in output
    assert "lineage hook         unchanged" in output
    assert not (sandbox.home / ".claude" / "hooks" / "chimeScripts").exists()
    assert len(lineage_commands(sandbox)) == 1
    hooks = json.loads(sandbox.settings_path.read_text(encoding="utf-8-sig"))["hooks"]
    assert list(hooks) == ["SessionStart"]


def test_declining_the_removal_keeps_the_extra_and_still_installs_the_new_ones(sandbox):
    install_chime_and_lineage(sandbox)
    keys = [*toggle("chime"), *["DownArrow"] * ROW["relay"], "Spacebar", "Enter"]

    output = sandbox.run(*sandbox.checklist(*keys, confirm=False), *no_except("chime", "relay"))

    assert "Nothing was removed." in output
    assert len(chime_commands(sandbox, "Stop")) == 1
    assert len(sandbox.relay_entries()) == 1
    assert "chime hooks          unchanged" in output
    assert "relay hook           installed" in output


def test_a_remove_switch_removes_without_asking_and_leaves_the_others(sandbox):
    install_chime_and_lineage(sandbox)

    output = sandbox.run(*no_except("chime"), "-ChimeHooks", "remove")

    assert "QUESTION" not in output
    assert "chime hooks          removed" in output
    assert chime_commands_or_none(sandbox) == []
    assert len(lineage_commands(sandbox)) == 1


def test_a_remove_switch_for_an_extra_that_is_not_installed_runs_nothing(sandbox):
    output = sandbox.run(*no_except("chime"), "-ChimeHooks", "remove")

    assert "Removing:" not in output
    assert "chime hooks          skipped" in output


def test_a_remove_switch_for_the_backup_task_unregisters_it(sandbox):
    sandbox.run(*no_except("backup"), "-BackupTask", "yes")
    assert sandbox.task_count() == 1

    output = sandbox.run(*no_except("backup"), "-BackupTask", "remove")

    assert sandbox.task_count() == 0
    assert "history backup task  removed" in output


def test_a_remove_switch_for_the_sign_in_shortcut_keeps_the_desktop_one(sandbox):
    sandbox.run(*no_except("shortcut", "autostart"), "-Shortcut", "yes", "-Autostart", "yes")

    output = sandbox.run(*no_except("autostart"), "-Autostart", "remove")

    assert (sandbox.desktop / SHORTCUT).is_file()
    assert list(sandbox.startup.iterdir()) == []
    assert "sign-in autostart    removed" in output


def test_yes_to_all_reinstalls_what_is_installed_and_removes_nothing(sandbox):
    install_chime_and_lineage(sandbox)

    output = sandbox.run("-Yes", "-ToastHooks", "no", "-Shortcut", "no", "-Autostart", "no", "-RelayHook", "no", "-BackupTask", "no")

    assert "chime hooks          reinstalled" in output
    assert "lineage hook         reinstalled" in output
    assert "removed" not in output
    assert len(chime_commands(sandbox, "Stop")) == 1
    assert len(lineage_commands(sandbox)) == 1


def test_installing_or_reinstalling_the_sign_in_shortcut_checks_the_widget_dependencies(sandbox):
    sandbox.run(*no_except("autostart"), "-Autostart", "yes")

    output = sandbox.run(*no_except("autostart"), "-Autostart", "yes")

    assert "Checking dependencies (api, widget)" in output
    assert "sign-in autostart    reinstalled" in output



def handover_skill(sandbox) -> Path:
    return sandbox.home / ".claude" / "skills" / "handover" / "SKILL.md"


def test_the_handover_command_is_installed_reinstalled_and_removed_from_the_checklist(sandbox):
    keys = [*toggle("handover"), "Enter"]
    installed = sandbox.run(*sandbox.checklist(*keys), *no_except("handover"))
    assert handover_skill(sandbox).is_file()

    reinstalled = sandbox.run(*no_except("handover"), "-HandoverCommand", "yes")
    removed = sandbox.run(*sandbox.checklist(*keys), *no_except("handover"))

    assert "/handover command    installed" in installed
    assert "/handover command    reinstalled" in reinstalled
    assert "  - /handover command" in removed and "/handover command    removed" in removed
    assert not (sandbox.home / ".claude" / "skills").exists()
    assert not sandbox.settings_path.exists()


def test_the_users_own_handover_skill_is_left_alone_and_the_installer_says_why(sandbox):
    handover_skill(sandbox).parent.mkdir(parents=True)
    handover_skill(sandbox).write_text("my own skill", encoding="utf-8")

    output = sandbox.run(*no_except("handover"), "-HandoverCommand", "yes")

    assert "the Ledger did not install" in output
    assert "/handover command    skipped" in output
    assert handover_skill(sandbox).read_text(encoding="utf-8") == "my own skill"


def test_yes_installs_the_handover_command(sandbox):
    sandbox.run("-Yes", "-Shortcut", "no", "-Autostart", "no", "-ChimeHooks", "no", "-ToastHooks", "no",
                "-RelayHook", "no", "-LineageHook", "no", "-BackupTask", "no")

    assert handover_skill(sandbox).is_file()
