"""scripts/Ledger-Common.ps1: the shared helper's pure logic, run for real in Windows PowerShell.

Every case works on a throwaway folder or an injected resolver, so the real repo .env, the real
environment's BACKEND_PORT and the machine's installed tools are never consulted.
"""

import http.server
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
from pathlib import Path

import pytest

pytestmark = pytest.mark.skipif(
    sys.platform != "win32" or shutil.which("powershell.exe") is None,
    reason="the shared helper is a Windows PowerShell script",
)

HELPER = Path(__file__).resolve().parents[2] / "scripts" / "Ledger-Common.ps1"


def _run_ps(snippet: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess:
    """Dot-source the helper and run the snippet in a clean port environment."""
    script = f"$ErrorActionPreference = 'Stop'; . '{HELPER}'; {snippet}"
    environment = {k: v for k, v in os.environ.items() if k not in ("BACKEND_PORT", "FRONTEND_PORT", "GATEWAY_PORT")}
    environment.update(env or {})
    return subprocess.run(
        ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
        env=environment, capture_output=True, text=True, timeout=60, check=False,
    )


def _ps(snippet: str, env: dict[str, str] | None = None) -> str:
    """Run the snippet, assert it succeeded, return its stdout (stripped)."""
    result = _run_ps(snippet, env)
    assert result.returncode == 0, result.stdout + result.stderr
    return result.stdout.strip()


def test_read_env_file_skips_comments_and_blank_lines(tmp_path):
    env_file = tmp_path / ".env"
    env_file.write_text("# comment\n\nBACKEND_PORT=8511\n  FRONTEND_PORT = 8512 \n#GATEWAY_PORT=1\n", encoding="utf-8")

    output = _ps(f"$v = Read-EnvFile '{env_file}'; \"$($v.Count) $($v['BACKEND_PORT']) $($v['FRONTEND_PORT'])\"")

    assert output == "2 8511 8512"


def test_read_env_file_returns_nothing_when_file_is_missing(tmp_path):
    assert _ps(f"(Read-EnvFile '{tmp_path / 'absent.env'}').Count") == "0"


def test_resolve_port_prefers_explicit_over_env_file_and_environment():
    output = _ps(
        "Resolve-Port -Explicit 9000 -Name 'BACKEND_PORT' -Default 8501 -EnvFileValues @{ BACKEND_PORT = '8511' }",
        env={"BACKEND_PORT": "8522"},
    )
    assert output == "9000"


def test_resolve_port_prefers_env_file_over_environment():
    output = _ps(
        "Resolve-Port -Name 'BACKEND_PORT' -Default 8501 -EnvFileValues @{ BACKEND_PORT = '8511' }",
        env={"BACKEND_PORT": "8522"},
    )
    assert output == "8511"


def test_resolve_port_prefers_environment_over_default():
    assert _ps("Resolve-Port -Name 'BACKEND_PORT' -Default 8501", env={"BACKEND_PORT": "8522"}) == "8522"


def test_resolve_port_falls_back_to_default():
    assert _ps("Resolve-Port -Name 'BACKEND_PORT' -Default 8501") == "8501"


def test_missing_prerequisites_reports_absent_tool_with_its_download_page():
    output = _ps("Get-MissingPrerequisites -Resolver { param($c) $c -ne 'node' } | ForEach-Object { \"$($_.Name) $($_.Url)\" }")
    assert output == "Node https://nodejs.org/en/download"


def test_missing_prerequisites_ignores_docker_without_remote():
    assert _ps("@(Get-MissingPrerequisites -Resolver { $false }).Name -join ','") == "Python,Node"


def test_missing_prerequisites_includes_docker_with_remote():
    assert _ps("@(Get-MissingPrerequisites -Remote -Resolver { $false }).Name -join ','") == "Python,Node,Docker"


def test_missing_prerequisites_is_empty_when_everything_is_present():
    assert _ps("@(Get-MissingPrerequisites -Remote -Resolver { $true }).Count") == "0"


def test_files_stamp_changes_when_a_file_changes(tmp_path):
    lock = tmp_path / "package-lock.json"
    lock.write_text("one", encoding="utf-8")
    before = _ps(f"Get-FilesStamp '{lock}'")
    lock.write_text("two", encoding="utf-8")

    after = _ps(f"Get-FilesStamp '{lock}'")

    assert before != after


def test_files_stamp_is_stable_for_unchanged_files(tmp_path):
    lock = tmp_path / "package-lock.json"
    lock.write_text("one", encoding="utf-8")
    assert _ps(f"Get-FilesStamp '{lock}'") == _ps(f"Get-FilesStamp '{lock}'")


def test_stamp_matches_only_the_value_written(tmp_path):
    stamp = tmp_path / ".stamp"

    output = _ps(
        f"$a = Test-Stamp '{stamp}' 'abc'; Write-Stamp '{stamp}' 'abc'; "
        f"$b = Test-Stamp '{stamp}' 'abc'; $c = Test-Stamp '{stamp}' 'xyz'; \"$a $b $c\""
    )

    assert output == "False True False"


def _resolve(saved: str = "@{}", free: str = "$true", reuse: str = "$false", extra: str = "") -> str:
    """Resolve BACKEND_PORT with an injected notion of which ports are free; return 'port source'."""
    return _ps(
        f"$r = Resolve-LedgerPort -Name 'BACKEND_PORT' -SavedPorts {saved} "
        f"-IsFree {{ param($p) {free} }} -ReuseWhen {{ param($p) {reuse} }} {extra}; \"$($r.Port) $($r.Source)\""
    )


def test_resolve_ledger_port_scans_from_the_start_of_the_range_on_first_run():
    assert _resolve() == "8501 scanned"


def test_resolve_ledger_port_skips_busy_ports_while_scanning():
    assert _resolve(free="$p -ge 8503") == "8503 scanned"


def test_resolve_ledger_port_reuses_the_saved_port_when_it_is_free():
    assert _resolve(saved="@{ BACKEND_PORT = 8520 }") == "8520 saved"


def test_resolve_ledger_port_repicks_when_another_program_holds_the_saved_port():
    assert _resolve(saved="@{ BACKEND_PORT = 8520 }", free="$p -ne 8520") == "8501 scanned"


def test_resolve_ledger_port_reuses_a_busy_saved_port_held_by_this_app():
    assert _resolve(saved="@{ BACKEND_PORT = 8520 }", free="$p -ne 8520", reuse="$p -eq 8520") == "8520 saved"


def test_resolve_ledger_port_prefers_explicit_then_env_file_over_saved():
    saved = "@{ BACKEND_PORT = 8520 }"
    assert _resolve(saved=saved, extra="-Explicit 9000 -EnvFileValues @{ BACKEND_PORT = '8511' }") == "9000 parameter"
    assert _resolve(saved=saved, extra="-EnvFileValues @{ BACKEND_PORT = '8511' }") == "8511 env"


def test_resolve_ledger_port_does_not_hand_out_an_excluded_port():
    assert _resolve(extra="-Exclude 8501,8502") == "8503 scanned"


def test_resolve_ledger_port_fails_when_the_range_is_full():
    result = _run_ps("Resolve-LedgerPort -Name 'BACKEND_PORT' -IsFree { $false }")

    assert result.returncode != 0
    assert "No free port left in 8501-8599" in result.stderr + result.stdout


def test_saved_ports_round_trip_and_keep_other_services(tmp_path):
    ports_file = tmp_path / "ports.json"

    output = _ps(
        f"Save-Port -Name 'BACKEND_PORT' -Port 8510 -Path '{ports_file}'; "
        f"Save-Port -Name 'FRONTEND_PORT' -Port 8511 -Path '{ports_file}'; "
        f"$s = Get-SavedPorts -Path '{ports_file}'; \"$($s['BACKEND_PORT']) $($s['FRONTEND_PORT'])\""
    )

    assert output == "8510 8511"


def test_saved_ports_are_empty_before_the_first_run(tmp_path):
    assert _ps(f"(Get-SavedPorts -Path '{tmp_path / 'none.json'}').Count") == "0"


def test_port_free_is_false_while_a_listener_holds_it():
    output = _ps(
        "$l = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback, 0); $l.Start(); "
        "$port = $l.LocalEndpoint.Port; $busy = Test-PortFree -Port $port; $l.Stop(); "
        "$freed = Test-PortFree -Port $port; \"$busy $freed\""
    )
    assert output == "False True"


def test_prerequisite_check_names_the_missing_tool_and_returns_false():
    output = _ps("Test-Prerequisites -Resolver { param($c) $c -ne 'node' } 6>&1")
    assert output.splitlines() == ["Node is not installed. Download it from https://nodejs.org/en/download", "False"]


def test_prerequisite_check_passes_silently_when_everything_is_present():
    assert _ps("Test-Prerequisites -Resolver { $true } 6>&1") == "True"


def test_prerequisite_check_ignores_missing_docker_without_remote():
    assert _ps("Test-Prerequisites -Resolver { param($c) $c -ne 'docker' } 6>&1") == "True"


def test_prerequisite_check_names_docker_with_remote():
    output = _ps("Test-Prerequisites -Remote -Resolver { param($c) $c -ne 'docker' } 6>&1")
    assert output.splitlines() == ["Docker is not installed. Download it from https://www.docker.com/products/docker-desktop/", "False"]


# --- dependency repair -------------------------------------------------------------------------

# Stands in for the real installer: records each step and leaves behind what the real one would.
FAKE_INSTALLER = r"""
$calls = New-Object System.Collections.Generic.List[string]
$installer = {
    param($s)
    $calls.Add("$($s.Component):$($s.Action)")
    switch ($s.Action) {
        'venv' { New-Item -ItemType File -Force "$($s.Directory)\.venv\Scripts\python.exe" | Out-Null }
        'npm' { New-Item -ItemType File -Force "$($s.Directory)\node_modules\pkg\index.js" | Out-Null }
        'electron' { New-Item -ItemType File -Force "$($s.Directory)\node_modules\electron\dist\electron.exe" | Out-Null }
    }
    $true
}
"""
CALLS = '($calls -join ",")'


@pytest.fixture
def repo(tmp_path):
    """A repo whose venv and node_modules folders exist but are empty."""
    (tmp_path / "api" / ".venv").mkdir(parents=True)
    (tmp_path / "api" / "requirements.txt").write_text("fastapi\n", encoding="utf-8")
    (tmp_path / "api" / "requirements-dev.txt").write_text("-r requirements.txt\npytest\n", encoding="utf-8")
    for name in ("web", "widget"):
        (tmp_path / name / "node_modules").mkdir(parents=True)
        (tmp_path / name / "package-lock.json").write_text("{}", encoding="utf-8")
    return tmp_path


def _plan(root: Path) -> str:
    return _ps(f"(Get-DependencyRepairs -RepoRoot '{root}' | ForEach-Object {{ \"$($_.Component):$($_.Action)\" }}) -join ','")


def _repair(root: Path, component: str = "") -> str:
    """Run the repair with the fake installer; return the steps it was asked to perform."""
    only = f"-Component {component}" if component else ""
    return _ps(f"{FAKE_INSTALLER} Invoke-DependencyRepair -RepoRoot '{root}' {only} -Installer $installer 6>$null; {CALLS}")


def test_repair_plans_everything_when_the_folders_exist_but_are_empty(repo):
    assert _plan(repo) == "api:venv,api:pip,web:npm,widget:npm,widget:electron"


def test_repair_rebuilds_empty_folders_then_has_nothing_left_to_do(repo):
    assert _repair(repo) == "api:venv,api:pip,web:npm,widget:npm,widget:electron"
    assert _plan(repo) == ""


def test_repair_installs_nothing_when_everything_is_current(repo):
    _repair(repo)

    assert _repair(repo) == ""


def test_repair_fetches_only_the_electron_binary_when_it_is_missing(repo):
    _repair(repo)
    (repo / "widget" / "node_modules" / "electron" / "dist" / "electron.exe").unlink()

    assert _repair(repo) == "widget:electron"


def test_repair_reinstalls_packages_when_the_lockfile_changed(repo):
    _repair(repo)
    (repo / "web" / "package-lock.json").write_text('{"changed": true}', encoding="utf-8")

    assert _repair(repo) == "web:npm"


def test_repair_reinstalls_requirements_when_they_changed(repo):
    _repair(repo)
    (repo / "api" / "requirements.txt").write_text("fastapi\nuvicorn\n", encoding="utf-8")

    assert _repair(repo) == "api:pip"


def test_repair_only_touches_the_components_asked_for(repo):
    assert _repair(repo, component="widget") == "widget:npm,widget:electron"


def test_repair_stops_with_a_named_error_when_an_install_fails(repo):
    result = _run_ps(f"Invoke-DependencyRepair -RepoRoot '{repo}' -Component web -Installer {{ $false }} 6>$null")

    assert result.returncode != 0
    assert "Installing the web packages (npm ci) failed" in result.stderr + result.stdout


def test_repair_leaves_no_stamp_behind_when_an_install_fails(repo):
    _run_ps(f"Invoke-DependencyRepair -RepoRoot '{repo}' -Component web -Installer {{ $false }} 6>$null")

    assert "web:npm" in _plan(repo)


def test_repair_fails_when_electron_is_still_missing_after_its_step(repo):
    result = _run_ps(f"Invoke-DependencyRepair -RepoRoot '{repo}' -Component widget -Installer {{ $true }} 6>$null")

    assert result.returncode != 0
    assert "Electron binary is missing" in result.stderr + result.stdout


# --- start verification ------------------------------------------------------------------------

def test_wait_until_returns_true_at_once_when_the_condition_holds():
    assert _ps("Wait-Until -Condition { $true } -TimeoutSeconds 0") == "True"


def test_wait_until_returns_true_once_the_condition_turns_true():
    output = _ps("$n = 0; Wait-Until -Condition { $script:n++; $script:n -ge 3 } -TimeoutSeconds 10 -IntervalSeconds 0.05")
    assert output == "True"


def test_wait_until_returns_false_when_the_timeout_passes():
    assert _ps("Wait-Until -Condition { $false } -TimeoutSeconds 1 -IntervalSeconds 0.1") == "False"


def test_http_up_is_true_for_a_server_answering_200():
    server = http.server.HTTPServer(("127.0.0.1", 0), http.server.SimpleHTTPRequestHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        assert _ps(f"Test-HttpUp -Url 'http://127.0.0.1:{server.server_port}/'") == "True"
    finally:
        server.shutdown()
        server.server_close()


def test_http_up_is_false_when_nothing_listens():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        closed_port = probe.getsockname()[1]

    assert _ps(f"Test-HttpUp -Url 'http://127.0.0.1:{closed_port}/'") == "False"


def test_start_summary_lists_each_piece_and_passes_when_nothing_failed():
    output = _ps(
        "Write-StartSummary -Result @("
        "[PSCustomObject]@{ Name = 'backend'; State = 'running'; Address = 'http://localhost:8501' },"
        "[PSCustomObject]@{ Name = 'widget'; State = 'skipped'; Address = $null }) 6>&1"
    )
    assert output.splitlines() == ["backend   running  http://localhost:8501", "widget    skipped", "True"]


def test_start_summary_fails_when_a_piece_did_not_come_up():
    output = _ps(
        "Write-StartSummary -Result @("
        "[PSCustomObject]@{ Name = 'backend'; State = 'running'; Address = 'http://localhost:8501' },"
        "[PSCustomObject]@{ Name = 'frontend'; State = 'failed'; Address = 'http://localhost:8502' }) 6>&1"
    )
    assert output.splitlines() == ["backend   running  http://localhost:8501", "frontend  failed  http://localhost:8502", "False"]


# --- relay hook staleness ----------------------------------------------------------------------

def _settings_with_relay(tmp_path: Path, port: int | None) -> Path:
    """A throwaway settings.json; with a port, it holds the relay hook installed for that port."""
    hooks: dict = {}
    if port is not None:
        command = f'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:/u/ledgerScripts/Relay-PermissionRequest.ps1" -Port {port}'
        hooks["PermissionRequest"] = [{"matcher": "", "hooks": [{"type": "command", "command": command, "timeout": 1810}]}]
    settings = tmp_path / "settings.json"
    settings.write_text(json.dumps({"hooks": hooks}), encoding="utf-8")
    return settings


def _update(settings: Path, backend_port: int, interactive: str, answer: str = "$true", extra: str = "") -> list[str]:
    """Run Update-StaleRelayHook with fakes; lines are what it printed, then what the fakes recorded."""
    output = _ps(
        f"$log = New-Object System.Collections.Generic.List[string]; "
        f"Update-StaleRelayHook -BackendPort {backend_port} -SettingsPath '{settings}' -Interactive {interactive} {extra} "
        f"-Reinstall {{ param($p) $log.Add(\"reinstall:$p\") }} "
        f"-Ask {{ param($q) $log.Add('asked'); {answer} }} 6>&1; "
        f"$log -join ','"
    )
    return output.splitlines()


def test_relay_hook_port_is_read_from_the_installed_command(tmp_path):
    settings = _settings_with_relay(tmp_path, 8511)
    assert _ps(f"Get-RelayHookPort -SettingsPath '{settings}'") == "8511"


def test_relay_hook_port_is_empty_when_the_hook_is_not_installed(tmp_path):
    settings = _settings_with_relay(tmp_path, None)
    assert _ps(f"$null -eq (Get-RelayHookPort -SettingsPath '{settings}')") == "True"


def test_relay_hook_port_is_empty_when_there_is_no_settings_file(tmp_path):
    assert _ps(f"$null -eq (Get-RelayHookPort -SettingsPath '{tmp_path / 'absent.json'}')") == "True"


def test_stale_relay_hook_is_reinstalled_when_the_console_user_agrees(tmp_path):
    lines = _update(_settings_with_relay(tmp_path, 8511), 8520, interactive="$true", answer="$true")

    assert lines[-3:] == ["Reinstalled the relay hook for port 8520.", "reinstalled", "asked,reinstall:8520"]


def test_stale_relay_hook_is_left_alone_when_the_console_user_declines(tmp_path):
    lines = _update(_settings_with_relay(tmp_path, 8511), 8520, interactive="$true", answer="$false")

    assert lines[-2:] == ["declined", "asked"]


def test_stale_relay_hook_is_reinstalled_with_a_notice_when_there_is_no_console(tmp_path):
    lines = _update(_settings_with_relay(tmp_path, 8511), 8520, interactive="$false")

    assert lines[-3:] == ["Reinstalled the relay hook for port 8520.", "reinstalled", "reinstall:8520"]


def test_stale_relay_hook_is_reinstalled_without_asking_when_told_to_assume_yes(tmp_path):
    lines = _update(_settings_with_relay(tmp_path, 8511), 8520, interactive="$true", extra="-Yes")

    assert lines[-2:] == ["reinstalled", "reinstall:8520"]


def test_relay_hook_that_is_not_installed_is_not_mentioned_or_installed(tmp_path):
    assert _update(_settings_with_relay(tmp_path, None), 8520, interactive="$true") == ["current"]


def test_relay_hook_on_the_current_port_is_left_alone_silently(tmp_path):
    assert _update(_settings_with_relay(tmp_path, 8520), 8520, interactive="$true") == ["current"]


# --- role, config root and port ranges ----------------------------------------------------------


@pytest.fixture
def checkout(tmp_path):
    """A dev copy: a folder with no release manifest."""
    folder = tmp_path / "checkout"
    folder.mkdir()
    return folder


@pytest.fixture
def stable_copy(tmp_path):
    """A stable copy's folder: holds a release manifest."""
    folder = tmp_path / "stable-copy"
    folder.mkdir()
    (folder / "ledger-release.json").write_text('{"version": "1.0.0"}', encoding="utf-8")
    return folder


def _install_stable(home: Path) -> None:
    """Make `<home>\\app\\current\\ledger-release.json` exist, which is what 'stable installed' means."""
    current = home / "app" / "current"
    current.mkdir(parents=True)
    (current / "ledger-release.json").write_text('{"version": "1.0.0"}', encoding="utf-8")


def test_role_is_dev_without_a_manifest_and_stable_with_one(checkout, stable_copy):
    assert _ps(f"Get-LedgerRole -Root '{checkout}'") == "dev"
    assert _ps(f"Get-LedgerRole -Root '{stable_copy}'") == "stable"


def test_stable_home_is_the_variable_when_set(tmp_path):
    assert _ps("Get-LedgerStableHome", env={"LEDGER_STABLE_HOME": str(tmp_path / "h")}) == str(tmp_path / "h")


def test_stable_home_defaults_to_ledger_in_local_app_data_when_unset():
    expected = _ps("Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Ledger'")
    assert _ps("Get-LedgerStableHome", env={"LEDGER_STABLE_HOME": ""}) == expected


def test_stable_is_installed_only_when_the_current_version_holds_a_manifest(tmp_path):
    home = tmp_path / "stable-home"
    env = {"LEDGER_STABLE_HOME": str(home)}
    assert _ps("Test-LedgerStableInstalled", env=env) == "False"
    (home / "app" / "current").mkdir(parents=True)
    assert _ps("Test-LedgerStableInstalled", env=env) == "False"

    _install_stable(tmp_path / "other-home")

    assert _ps("Test-LedgerStableInstalled", env={"LEDGER_STABLE_HOME": str(tmp_path / "other-home")}) == "True"


def test_config_root_is_the_repo_root_for_dev_and_the_stable_home_for_stable(tmp_path, checkout, stable_copy):
    env = {"LEDGER_STABLE_HOME": str(tmp_path / "h")}
    assert _ps(f"Get-LedgerConfigRoot -Root '{checkout}'", env=env) == str(checkout)
    assert _ps(f"Get-LedgerConfigRoot -Root '{stable_copy}'", env=env) == str(tmp_path / "h")


def test_env_ports_and_run_files_live_in_the_config_root(tmp_path, checkout, stable_copy):
    env = {"LEDGER_STABLE_HOME": str(tmp_path / "h")}
    snippet = "(Get-LedgerEnvFile -Root '{r}'), (Get-LedgerPortsFile -Root '{r}'), (Get-LedgerRunFile -Root '{r}') -join '|'"

    assert _ps(snippet.format(r=checkout), env=env) == f"{checkout}\\.env|{checkout}\\.ledger-ports.json|{checkout}\\.ledger-run.json"
    home = tmp_path / "h"
    assert _ps(snippet.format(r=stable_copy), env=env) == f"{home}\\.env|{home}\\.ledger-ports.json|{home}\\.ledger-run.json"


def test_saving_a_stable_port_creates_the_stable_home(tmp_path, stable_copy):
    home = tmp_path / "h"

    _ps(f"Save-Port -Name 'BACKEND_PORT' -Port 8505 -Path (Get-LedgerPortsFile -Root '{stable_copy}')", env={"LEDGER_STABLE_HOME": str(home)})

    assert json.loads((home / ".ledger-ports.json").read_text(encoding="utf-8-sig")) == {"BACKEND_PORT": 8505}


def test_state_dir_follows_the_data_dir_variable_then_the_role(tmp_path, checkout, stable_copy):
    env = {"LEDGER_STABLE_HOME": str(tmp_path / "h"), "LEDGER_DATA_DIR": ""}
    assert _ps(f"Get-LedgerStateDir -Root '{checkout}'", env=env) == f"{checkout}\\api\\.ledger"
    assert _ps(f"Get-LedgerStateDir -Root '{stable_copy}'", env=env) == f"{tmp_path / 'h'}\\data\\.ledger"
    assert _ps(f"Get-LedgerStateDir -Root '{checkout}'", env={**env, "LEDGER_DATA_DIR": str(tmp_path / "d")}) == f"{tmp_path / 'd'}\\.ledger"


def _range(root: Path, home: Path) -> str:
    return _ps(f"$r = Get-LedgerPortRange -Root '{root}'; \"$($r[0])-$($r[-1])\"", env={"LEDGER_STABLE_HOME": str(home)})


def test_port_range_is_the_whole_span_for_dev_when_no_stable_copy_is_installed(tmp_path, checkout):
    assert _range(checkout, tmp_path / "h") == "8501-8599"


def test_port_range_is_the_upper_slice_for_dev_while_a_stable_copy_is_installed(tmp_path, checkout):
    _install_stable(tmp_path / "h")
    assert _range(checkout, tmp_path / "h") == "8510-8599"


def test_port_range_is_the_lower_slice_for_stable_with_or_without_the_install_record(tmp_path, stable_copy):
    assert _range(stable_copy, tmp_path / "h") == "8501-8509"
    _install_stable(tmp_path / "h")
    assert _range(stable_copy, tmp_path / "h") == "8501-8509"


def _resolve_in(range_expr: str, saved: str = "@{}", extra: str = "") -> str:
    return _ps(
        f"$r = Resolve-LedgerPort -Name 'BACKEND_PORT' -SavedPorts {saved} -Range ({range_expr}) "
        f"-IsFree {{ param($p) $true }} {extra}; \"$($r.Port) $($r.Source)\""
    )


def test_resolve_ledger_port_scans_the_given_range():
    assert _resolve_in("8510..8599") == "8510 scanned"


def test_resolve_ledger_port_drops_a_saved_port_outside_the_range_in_dev_beside_stable(tmp_path, checkout):
    _install_stable(tmp_path / "h")
    output = _ps(
        "$r = Resolve-LedgerPort -Name 'BACKEND_PORT' -SavedPorts @{ BACKEND_PORT = 8501 } "
        f"-Range (Get-LedgerPortRange -Root '{checkout}') -IsFree {{ param($p) $true }}; \"$($r.Port) $($r.Source)\"",
        env={"LEDGER_STABLE_HOME": str(tmp_path / "h")},
    )
    assert output == "8510 scanned"


def test_resolve_ledger_port_keeps_a_saved_port_inside_the_range():
    assert _resolve_in("8510..8599", saved="@{ BACKEND_PORT = 8520 }") == "8520 saved"


def test_resolve_ledger_port_uses_explicit_and_env_ports_even_outside_the_range():
    assert _resolve_in("8510..8599", extra="-Explicit 8501") == "8501 parameter"
    assert _resolve_in("8510..8599", extra="-EnvFileValues @{ BACKEND_PORT = '8502' }") == "8502 env"


def test_resolve_ledger_port_names_the_range_when_it_is_full():
    result = _run_ps("Resolve-LedgerPort -Name 'BACKEND_PORT' -Range (8501..8509) -IsFree { $false }")

    assert result.returncode != 0
    assert "No free port left in 8501-8509" in result.stderr + result.stdout


def test_default_range_follows_the_role_of_the_copy_in_use(tmp_path):
    _install_stable(tmp_path / "h")
    env = {"LEDGER_STABLE_HOME": str(tmp_path / "h")}

    assert _ps("(Resolve-LedgerPort -Name 'BACKEND_PORT' -IsFree { $true }).Port", env=env) == "8510"
    assert _ps("(Resolve-LedgerPort -Name 'BACKEND_PORT' -IsFree { $true }).Port") == "8501"


def _plan_of(root: Path, home: Path, switches: str = "") -> dict[str, str]:
    output = _ps(
        f"$p = Get-LedgerStartPlan -Root '{root}' {switches}; "
        "\"role=$($p.Role) frontend=$($p.OwnFrontend) widget=$($p.StartWidget) relay=$($p.CheckRelayHook) components=$($p.Components -join ',')\"",
        env={"LEDGER_STABLE_HOME": str(home)},
    )
    return dict(pair.split("=") for pair in output.split())


def test_start_plan_for_dev_without_stable_runs_everything_and_checks_the_relay_hook(tmp_path, checkout):
    assert _plan_of(checkout, tmp_path / "h") == {
        "role": "dev", "frontend": "True", "widget": "True", "relay": "True", "components": "api,web,widget"}


def test_start_plan_for_dev_beside_stable_skips_the_relay_check_and_the_widget(tmp_path, checkout):
    _install_stable(tmp_path / "h")
    assert _plan_of(checkout, tmp_path / "h") == {
        "role": "dev", "frontend": "True", "widget": "False", "relay": "False", "components": "api,web"}


def test_start_plan_for_dev_beside_stable_starts_the_widget_when_asked_but_still_skips_the_relay_check(tmp_path, checkout):
    _install_stable(tmp_path / "h")
    plan = _plan_of(checkout, tmp_path / "h", "-Widget")
    assert (plan["widget"], plan["relay"], plan["components"]) == ("True", "False", "api,web,widget")


def test_start_plan_no_widget_beats_widget(tmp_path, checkout):
    _install_stable(tmp_path / "h")
    assert _plan_of(checkout, tmp_path / "h", "-Widget -NoWidget")["widget"] == "False"
    assert _plan_of(checkout, tmp_path / "other", "-NoWidget")["components"] == "api,web"


def test_start_plan_for_stable_has_no_frontend_and_keeps_the_widget_and_relay_check(tmp_path, stable_copy):
    _install_stable(tmp_path / "h")
    assert _plan_of(stable_copy, tmp_path / "h") == {
        "role": "stable", "frontend": "False", "widget": "True", "relay": "True", "components": "api,widget"}


def test_requirements_file_is_the_dev_one_in_a_checkout_and_the_plain_one_in_a_package(tmp_path):
    (tmp_path / "package").mkdir()
    (tmp_path / "package" / "requirements.txt").write_text("fastapi\n", encoding="utf-8")
    (tmp_path / "checkout").mkdir()
    (tmp_path / "checkout" / "requirements-dev.txt").write_text("-r requirements.txt\n", encoding="utf-8")

    assert _ps(f"Get-RequirementsFile -ApiDir '{tmp_path / 'package'}'") == "requirements.txt"
    assert _ps(f"Get-RequirementsFile -ApiDir '{tmp_path / 'checkout'}'") == "requirements-dev.txt"


# --- installed extras --------------------------------------------------------------------------

ABSENT_TASK = "Ledger Test Task That Does Not Exist"
HOOK_SCRIPTS = {
    "toast": ("Notification", "Send-ClaudeToast.ps1"),
    "chime": ("Stop", "Play-ClaudeChime.ps1"),
    "relay": ("PermissionRequest", "Relay-PermissionRequest.ps1"),
    "lineage": ("SessionStart", "Register-SessionLineage.ps1"),
}


def _extra_sandbox(tmp_path: Path, hooks: dict[str, str] | None = None, relay_port: int | None = None) -> dict[str, Path]:
    """Throwaway Desktop, Startup and settings.json; hooks maps an extra to the folder its command runs from."""
    desktop, startup = tmp_path / "desktop", tmp_path / "startup"
    desktop.mkdir()
    startup.mkdir()
    events: dict = {}
    for key, folder in (hooks or {}).items():
        event, script = HOOK_SCRIPTS[key]
        command = f'powershell.exe -NoProfile -File "{folder}/{script}"'
        if key == "relay" and relay_port is not None:
            command += f" -Port {relay_port}"
        events[event] = [{"matcher": "", "hooks": [{"type": "command", "command": command}]}]
    settings = tmp_path / "settings.json"
    settings.write_text(json.dumps({"hooks": events}), encoding="utf-8")
    return {"desktop": desktop, "startup": startup, "settings": settings, "skill": tmp_path / "SKILL.md"}


def _extra_states(box: dict[str, Path], task_exists: str = "$false") -> dict[str, tuple[str, str]]:
    """Get-ExtraState over the sandbox; maps each key to (installed, port)."""
    output = _ps(
        f"Get-ExtraState -DesktopPath '{box['desktop']}' -StartupPath '{box['startup']}' "
        f"-SettingsPath '{box['settings']}' -SkillPath '{box['skill']}' -TaskName '{ABSENT_TASK}' -TaskExists {{ param($n) {task_exists} }} | "
        f"ForEach-Object {{ \"$($_.Key)|$($_.Installed)|$($_.Port)\" }}"
    )
    states = {}
    for line in output.splitlines():
        key, installed, port = line.split("|")
        states[key] = (installed, port)
    return states


def test_extras_are_all_reported_not_installed_on_a_clean_machine(tmp_path):
    states = _extra_states(_extra_sandbox(tmp_path))

    assert list(states) == ["shortcut", "autostart", "chime", "toast", "relay", "lineage", "handover", "backup"]
    assert {installed for installed, _ in states.values()} == {"False"}


def test_extras_report_missing_settings_file_as_no_hooks_installed(tmp_path):
    box = _extra_sandbox(tmp_path)
    box["settings"].unlink()

    assert {key: s[0] for key, s in _extra_states(box).items() if key in HOOK_SCRIPTS} == {
        "chime": "False", "toast": "False", "relay": "False", "lineage": "False"}


@pytest.mark.parametrize("body, installed", [
    ("---\nname: handover\n---\n<!-- ledger-skill: handover -->\n", "True"),
    ("---\nname: handover\n---\nMy own notes on <!-- ledger-skill: handover --> lines.\n", "False"),
])
def test_the_handover_command_is_installed_only_when_its_file_is_marked(tmp_path, body, installed):
    box = _extra_sandbox(tmp_path)
    box["skill"].write_text(body, encoding="utf-8")

    assert _extra_states(box)["handover"][0] == installed


def test_shortcut_is_installed_when_the_desktop_link_exists(tmp_path):
    box = _extra_sandbox(tmp_path)
    (box["desktop"] / "Ledger Widget.lnk").write_bytes(b"")

    states = _extra_states(box)

    assert (states["shortcut"][0], states["autostart"][0]) == ("True", "False")


def test_autostart_is_installed_when_the_startup_link_exists(tmp_path):
    box = _extra_sandbox(tmp_path)
    (box["startup"] / "Ledger Widget.lnk").write_bytes(b"")

    states = _extra_states(box)

    assert (states["shortcut"][0], states["autostart"][0]) == ("False", "True")


@pytest.mark.parametrize("key", list(HOOK_SCRIPTS))
def test_hook_is_installed_when_settings_name_its_script(tmp_path, key):
    states = _extra_states(_extra_sandbox(tmp_path, {key: "C:/home/hooks"}))

    assert states[key][0] == "True"
    assert {k for k, (installed, _) in states.items() if installed == "True"} == {key}


def test_relay_row_reports_the_port_in_its_command(tmp_path):
    states = _extra_states(_extra_sandbox(tmp_path, {"relay": "C:/home/hooks"}, relay_port=8501))

    assert states["relay"] == ("True", "8501")


def test_relay_row_is_installed_with_no_port_when_its_command_names_none(tmp_path):
    states = _extra_states(_extra_sandbox(tmp_path, {"relay": "C:/home/hooks"}))

    assert states["relay"] == ("True", "")


def test_relay_row_has_no_port_when_not_installed(tmp_path):
    assert _extra_states(_extra_sandbox(tmp_path))["relay"] == ("False", "")


def test_rows_other_than_relay_have_no_port(tmp_path):
    box = _extra_sandbox(tmp_path, {key: "C:/home/hooks" for key in HOOK_SCRIPTS}, relay_port=8501)
    (box["desktop"] / "Ledger Widget.lnk").write_bytes(b"")

    states = _extra_states(box, task_exists="$true")

    assert {key: port for key, (_, port) in states.items() if key != "relay"} == {
        key: "" for key in states if key != "relay"}


def test_backup_is_not_installed_when_the_task_is_absent(tmp_path):
    assert _extra_states(_extra_sandbox(tmp_path))["backup"][0] == "False"


def test_backup_is_installed_when_the_task_exists(tmp_path):
    states = _extra_states(_extra_sandbox(tmp_path), task_exists="$n -eq '" + ABSENT_TASK + "'")

    assert states["backup"][0] == "True"


# --- the extras catalog, plan and checklist -----------------------------------------------------

EXTRA_KEYS = ["shortcut", "autostart", "chime", "toast", "relay", "lineage", "handover", "backup"]


def _state_snippet(installed: list[str], relay_port: int | None = None) -> str:
    """PowerShell that builds $state like Get-ExtraState would, with the given extras installed."""
    rows = []
    for key in EXTRA_KEYS:
        port = relay_port if key == "relay" and key in installed else None
        rows.append(f"[PSCustomObject]@{{ Key = '{key}'; Installed = ${key in installed}; Port = {'$null' if port is None else port} }}")
    return "$state = @(" + ", ".join(rows) + "); "


def _keys_snippet(keys: list[str]) -> str:
    """PowerShell for a key reader that hands out the scripted keys in order, and fails when they run out."""
    quoted = ", ".join(f"'{k}'" for k in keys)
    return (f"$script:keys = [System.Collections.Queue]@({quoted}); "
            "$reader = { if ($script:keys.Count -eq 0) { throw 'out of keys' }; [PSCustomObject]@{ Key = $script:keys.Dequeue() } }; ")


def _select(installed: list[str], keys: list[str], extra: str = "", relay_port: int | None = None) -> list[str]:
    """Run Read-ExtraSelection with scripted keys; returns the output lines (frames, then the result line)."""
    snippet = (_state_snippet(installed, relay_port) + _keys_snippet(keys)
               + f"$r = Read-ExtraSelection -State $state -ReadKey $reader -Redraw $false {extra}; "
               + "Write-Output \"RESULT|$($r.Cancelled)|$($r.Ticked -join ',')\"")
    return _ps(snippet).splitlines()


def _result(lines: list[str]) -> tuple[str, list[str]]:
    _, cancelled, ticked = lines[-1].split("|")
    return cancelled, [k for k in ticked.split(",") if k]


def test_catalog_lists_every_extra_in_state_order_with_all_three_texts():
    output = _ps("$script:LedgerExtraCatalog | ForEach-Object { \"$($_.Key)|$($_.Group)|$([bool]$_.Does)|$([bool]$_.Changes)|$([bool]$_.Declining)\" }")

    rows = [line.split("|") for line in output.splitlines()]
    assert [r[0] for r in rows] == EXTRA_KEYS
    assert [r[1] for r in rows] == ["Widget", "Widget", "Claude Code hooks", "Claude Code hooks",
                                     "Claude Code hooks", "Claude Code hooks", "Claude Code commands", "Scheduled"]
    assert all(r[2:] == ["True", "True", "True"] for r in rows)


def test_catalog_texts_state_what_the_specs_require():
    texts = {line.split("|")[0]: line.split("|", 1)[1] for line in _ps(
        "$script:LedgerExtraCatalog | ForEach-Object { \"$($_.Key)|$($_.Changes)|$($_.Does)\" }").splitlines()}

    assert "protocol handler" in texts["toast"] and "settings.json" in texts["toast"]
    assert "sound hooks" in texts["chime"] and "hooks\\chimeScripts" in texts["chime"]
    assert "session-start hook" in texts["lineage"] and "which session started which" in texts["lineage"]
    assert "skills\\handover" in texts["handover"] and "MCP server" in texts["handover"]


@pytest.mark.parametrize("installed, ticked, install, reinstall, remove", [
    ([], ["shortcut"], "shortcut", "", ""),                    # ticked and missing
    (["shortcut"], ["shortcut"], "", "shortcut", ""),          # ticked and installed
    (["shortcut"], [], "", "", "shortcut"),                    # unticked and installed
    ([], [], "", "", ""),                                      # unticked and missing
    (["chime", "backup"], ["backup", "toast"], "toast", "backup", "chime"),
])
def test_plan_sorts_each_extra_by_ticked_and_installed(installed, ticked, install, reinstall, remove):
    quoted = ",".join(f"'{k}'" for k in ticked)
    output = _ps(_state_snippet(installed) + f"$p = Get-ExtraPlan -State $state -Ticked @({quoted}); "
                 "\"$($p.Install -join ',')|$($p.Reinstall -join ',')|$($p.Remove -join ',')\"")

    assert output == f"{install}|{reinstall}|{remove}"


def test_checklist_prefills_installed_extras_and_returns_them_on_enter():
    lines = _select(["shortcut", "chime", "backup"], ["Enter"])

    assert _result(lines) == ("False", ["shortcut", "chime", "backup"])
    first_frame = lines[: lines.index("Up/Down move, Space ticks, Enter applies, Esc cancels.")]
    assert first_frame[1].startswith("> [x] Widget shortcut")
    assert first_frame[1].endswith("installed")
    assert sum(1 for line in first_frame if "[x]" in line) == 3


def test_checklist_on_a_clean_machine_starts_unticked():
    lines = _select([], ["Enter"])

    assert _result(lines) == ("False", [])
    assert not any("[x]" in line for line in lines)


def test_space_toggles_the_highlighted_row_and_arrows_move():
    lines = _select([], ["DownArrow", "DownArrow", "Spacebar", "UpArrow", "Spacebar", "Spacebar", "Enter"])

    assert _result(lines) == ("False", ["chime"])


def test_cursor_stays_within_the_rows():
    lines = _select([], ["UpArrow", "Spacebar"] + ["DownArrow"] * 20 + ["Spacebar", "Enter"])

    assert _result(lines) == ("False", ["shortcut", "backup"])


def test_escape_cancels_and_changes_nothing():
    lines = _select(["chime"], ["Spacebar", "DownArrow", "Spacebar", "Escape"])

    assert _result(lines) == ("True", ["chime"])


def test_initial_ticks_can_be_passed_in():
    lines = _select(["chime"], ["Enter"], extra="-Ticked @('backup')")

    assert _result(lines) == ("False", ["backup"])


def test_frame_shows_the_highlighted_rows_texts_and_follows_the_cursor():
    lines = _select([], ["DownArrow", "DownArrow", "DownArrow", "Enter"])
    text = "\n".join(lines)

    assert "What it changes: Copies the toast scripts" in text
    assert "registers the claudecode:// protocol handler" in text
    assert "What it does:    Plays a short sound" in text  # the earlier frame, on the chime row


def test_summary_line_updates_with_each_key():
    lines = _select(["chime", "toast"], ["Spacebar", "DownArrow", "DownArrow", "Spacebar", "Escape"])
    summaries = [line for line in lines if line.startswith("Will install")]

    start = "Will install: none  Will reinstall: chime, toast  Will remove: none  Unchanged: 6"
    added = "Will install: shortcut  Will reinstall: chime, toast  Will remove: none  Unchanged: 5"
    removed = "Will install: shortcut  Will reinstall: toast  Will remove: chime  Unchanged: 5"
    assert summaries == [start, added, added, added, removed]


@pytest.mark.parametrize("relay_port, app_port, label", [
    (8501, 8501, "installed (port 8501)"),
    (8501, 8502, "needs update (port 8501, app uses 8502)"),
])
def test_relay_row_label_shows_its_port_and_whether_it_is_current(relay_port, app_port, label):
    lines = _select(["relay"], ["Enter"], extra=f"-AppPort {app_port}", relay_port=relay_port)

    assert any(line.startswith("  [x] Relay hook") and line.endswith(label) for line in lines)
    assert _result(lines) == ("False", ["relay"])  # an out-of-date hook is ticked, so applying reinstalls it


def test_rows_not_installed_read_not_installed():
    lines = _select([], ["Enter"])

    assert all(line.endswith("not installed") for line in lines if "[ ]" in line)
