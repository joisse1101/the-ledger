<#
.SYNOPSIS
Stops what Start-Ledger.ps1 started: backend, frontend, widget and gateway.

.DESCRIPTION
Stops the backend and frontend windows and the widget (found via the PIDs Start-Ledger.ps1 recorded
to .ledger-run.json in the config root - the repo root, or the stable home for the stable copy - removed once used) and the gateway container (`docker compose down`,
same as gateway\Stop-Gateway.ps1) - all in one call. The gateway is stopped however it was started
(Remote mode from the dashboard or widget, -Remote, or gateway\Start-Gateway.ps1); when Docker isn't
running there is no gateway, so that step is skipped quietly.

Legacy: also stops a terminal host left by an older version (the process that kept the old browser
terminals' claude sessions running), from api\.ledger\terminal-host.json. This version starts none, so
the step does nothing unless an older host is still running. It asks the host to shut down first; a host
still running after 20 seconds is killed with its claude processes.

Only ever touches processes Start-Ledger.ps1 itself launched - it won't find or stop a
backend/frontend you started by hand in your own terminal (there's no .ledger-run.json for those),
and it leaves a widget that was already running when Start-Ledger.ps1 ran (no widget PID is recorded
for it).
Each window is stopped as a whole process tree (its `npm`/`vite`/`python` children included), not
just the outer PowerShell window.

-UninstallBackupTask removes the daily history-backup Scheduled Task that
hooks\ledgerScripts\Install-HistoryBackupTask.ps1 installs - opt-in
only, since that task is meant to keep running independently of whether the app itself is up.

.PARAMETER NoGateway
Leave the gateway container running.

.PARAMETER UninstallBackupTask
Also remove the daily history-backup scheduled task - see
hooks\ledgerScripts\Uninstall-HistoryBackupTask.ps1.

.PARAMETER Help
Show this help and exit (-h works too).

.EXAMPLE
.\Stop-Ledger.ps1
Stop backend + frontend + gateway.

.EXAMPLE
.\Stop-Ledger.ps1 -NoGateway
Stop backend + frontend, leave the gateway container running.

.EXAMPLE
.\Stop-Ledger.ps1 -UninstallBackupTask
Also remove the daily history-backup scheduled task.

.LINK
.\hooks\ledgerScripts\Install-HistoryBackupTask.ps1 installs the scheduled task this script's
-UninstallBackupTask removes.
#>

param(
    [switch]$NoGateway,
    [switch]$UninstallBackupTask,
    [switch]$Help
)

if ($Help) {
    Get-Help $PSCommandPath -Detailed
    return
}

. (Join-Path $PSScriptRoot 'scripts\Ledger-Common.ps1')

if ($UninstallBackupTask) {
    Write-Host "Removing the daily history-backup scheduled task..."
    try {
        & (Join-Path $PSScriptRoot 'hooks\ledgerScripts\Uninstall-HistoryBackupTask.ps1')
    } catch {
        Write-Warning "Failed to remove the history-backup task: $_"
    }
}

$stateFile = Get-LedgerRunFile -Root $PSScriptRoot

if (Test-Path $stateFile) {
    $state = Get-Content $stateFile -Raw | ConvertFrom-Json
    $targets = @(
        [PSCustomObject]@{ Name = 'backend'; Id = $state.BackendPid }
        [PSCustomObject]@{ Name = 'frontend'; Id = $state.FrontendPid }
        [PSCustomObject]@{ Name = 'widget'; Id = $state.WidgetPid }
    )
    foreach ($target in $targets) {
        # No recorded PID: Start-Ledger.ps1 reused it (a backend) or found it running (the widget).
        if (-not $target.Id) {
            Write-Host "$($target.Name) wasn't started by Start-Ledger.ps1 - leaving it alone."
            continue
        }
        if ($target.Id -and (Get-Process -Id $target.Id -ErrorAction SilentlyContinue)) {
            Write-Host "Stopping $($target.Name) (PID $($target.Id)) and its child processes..."
            & taskkill.exe /PID $target.Id /T /F | Out-Null
        } else {
            Write-Host "$($target.Name) isn't running (PID $($target.Id)) - nothing to stop."
        }
    }
    Remove-Item $stateFile -Force
} else {
    Write-Warning "No .ledger-run.json found - nothing recorded to stop for the backend/frontend (were they started with Start-Ledger.ps1?)."
}

# Legacy: an older version's terminal host outlived the backend; stop one that is still running.
Stop-TerminalHost -LedgerDir (Get-LedgerStateDir -Root $PSScriptRoot)

if ($NoGateway) {
    Write-Host "Leaving the gateway running (-NoGateway)."
    exit 0
}

if (Get-Command docker -ErrorAction SilentlyContinue) { & docker info *> $null }
if (-not (Get-Command docker -ErrorAction SilentlyContinue) -or $LASTEXITCODE -ne 0) {
    Write-Host "Docker isn't running - no gateway to stop."
    exit 0
}

Write-Host "Stopping gateway..."
Push-Location (Join-Path $PSScriptRoot 'gateway')
try {
    docker compose down -v
} finally {
    Pop-Location
}
if ($LASTEXITCODE -ne 0) {
    Write-Warning "Could not stop the gateway (is Docker Desktop running?)."
}
