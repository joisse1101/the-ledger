<#
.SYNOPSIS
Installs the Claude Code hooks for the current user: the toast notifications, and optionally the
Ledger relay hook.

.DESCRIPTION
By default this installs the toast-notification hooks: it copies everything in .\scripts into
%USERPROFILE%\.claude\hooks, registers the claudecode:// protocol handler, and merges the
Notification/Stop hooks into %USERPROFILE%\.claude\settings.json.

With -IncludeSessionControl it also installs the optional Ledger relay hook, which lets you answer a
live session's blocking prompts (tool-permission dialogs and questions) from the Ledger dashboard. It
copies .\ledgerScripts to %USERPROFILE%\.claude\hooks\ledgerScripts and registers a PermissionRequest
hook for it (empty matcher, timeout 1810s). The hook runs alongside the terminal dialog and stays
silent unless the dashboard answers, so Claude Code behaves exactly as if it weren't installed
otherwise. It also removes the earlier PreToolUse-based relay hook (entry and installed script), if
that is still present.

The relay hook has to know which port the Ledger API is on, so the install writes it into the hook's
command as -Port. It's resolved the same way Start-Ledger.ps1 does, through scripts\Ledger-Common.ps1:
-BackendPort, then BACKEND_PORT in the repo root's .env, then the port saved by an earlier start, then
the first free port in 8501-8599 (which is saved). Start-Ledger.ps1 offers to re-run this install when
the backend port no longer matches the hook's.

Run this directly (in your own PowerShell prompt) rather than embedding $env:USERPROFILE inside a
hook's "command" string in settings.json - Claude Code runs those via Git Bash or PowerShell
depending on the machine, and the two disagree on environment-variable syntax. This script resolves
$env:USERPROFILE once, up front, in a known shell, and writes the fully resolved literal path into
settings.json, so nothing needs to be expanded later when the hook actually fires.

Safe to re-run: copying is idempotent, and the settings.json merge updates hook entries that are
already there instead of duplicating them.

.PARAMETER IncludeSessionControl
Also install the optional Ledger relay hook (PermissionRequest).

.PARAMETER IncludeChimes
Also install the optional chime hooks: copies .\chimeScripts to %USERPROFILE%\.claude\hooks\chimeScripts
and adds one Stop entry (-Kind done) and one Notification entry (-Kind needs-input), both with an empty
matcher, next to any toast or other hooks already there. Independent of the dashboard.

.PARAMETER IncludeLineage
Also install the optional lineage hook: copies Register-SessionLineage.ps1 from .\ledgerScripts to
%USERPROFILE%\.claude\hooks\ledgerScripts and adds one SessionStart entry (empty matcher) that runs Register-SessionLineage.ps1 with -LinksFile.
The hook lets the dashboard show which session started which (for example a `claude -p` run by another
session). It adds one PowerShell start to every session start. Independent of the relay hook.

.PARAMETER IncludeHandoverCommand
Also install the optional /handover command: copies .\ledgerSkills\handover\SKILL.md to
%USERPROFILE%\.claude\skills\handover\SKILL.md. The command needs the Ledger's MCP server connected to
Claude Code. A handover skill there that the Ledger did not install is left as it is. Alone, with
-SkipToastHooks, it does not touch settings.json.

.PARAMETER BackendPort
The Ledger API's port to write into the relay hook. Only used with -IncludeSessionControl; when
omitted it comes from .env, the saved port, or the first free port in 8501-8599 (see above).

.PARAMETER LinksFile
Where the lineage hook records its links. Only used with -IncludeLineage; when omitted it is
session-links.jsonl in this copy's history folder (LEDGER_DATA_DIR, else the stable home's data folder
for a release, else api\.history). Install-Ledger.ps1 passes the stable copy's file.

.PARAMETER SkipToastHooks
Leave the toast hooks alone: don't copy the toast scripts, register the claudecode:// handler, or
touch the toast Notification/Stop hooks. Combine with -IncludeSessionControl, -IncludeChimes and/or
-IncludeLineage and/or -IncludeHandoverCommand to install only those. Does nothing on its own.

.PARAMETER Help
Show this help and exit (-h works too).

.EXAMPLE
.\Install-ClaudeHooks.ps1
Installs the toast hooks only.

.EXAMPLE
.\Install-ClaudeHooks.ps1 -IncludeSessionControl
Installs the toast hooks and the relay hook.

.EXAMPLE
.\Install-ClaudeHooks.ps1 -IncludeSessionControl -SkipToastHooks
Installs only the relay hook.

.EXAMPLE
.\Install-ClaudeHooks.ps1 -IncludeChimes -SkipToastHooks
Installs only the chime hooks (no toast, no BurntToast, no protocol handler).

.EXAMPLE
.\Install-ClaudeHooks.ps1 -IncludeHandoverCommand -SkipToastHooks
Installs only the /handover command.
#>
param(
    [switch]$IncludeSessionControl,
    [switch]$IncludeChimes,
    [switch]$IncludeLineage,
    [switch]$IncludeHandoverCommand,
    [switch]$SkipToastHooks,
    [int]$BackendPort,
    [string]$LinksFile,
    [switch]$Help
)

$ErrorActionPreference = 'Stop'

if ($Help) {
    Get-Help $PSCommandPath -Detailed
    return
}

$repoRoot = Split-Path $PSScriptRoot -Parent
. (Join-Path $repoRoot 'scripts\Ledger-Common.ps1')

# Empty = every PermissionRequest. The event only fires when a dialog is about to be shown, so there
# is nothing to narrow.
$relayMatcher = ''
# Seconds. Must stay above Relay-PermissionRequest.ps1's own wait (-TimeoutSeconds, default 1805) or
# Claude Code kills the hook mid-wait.
$relayHookTimeout = 1810

$changesSettings = (-not $SkipToastHooks) -or $IncludeSessionControl -or $IncludeChimes -or $IncludeLineage
if (-not $changesSettings -and -not $IncludeHandoverCommand) {
    Write-Host 'Nothing to install: -SkipToastHooks without -IncludeSessionControl, -IncludeChimes, -IncludeLineage or -IncludeHandoverCommand.'
    return
}

if ($IncludeHandoverCommand) {
    $skillPath = Get-HandoverSkillPath
    $blocked = Get-HandoverSkillBlock -Path $skillPath
    if ($blocked) {
        Write-Host "The /handover command was not installed: $blocked"
    } else {
        New-Item -ItemType Directory -Force -Path (Split-Path $skillPath) | Out-Null
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'ledgerSkills\handover\SKILL.md') -Destination $skillPath -Force
        Write-Host "Copied the /handover command to $skillPath (it needs the Ledger's MCP server connected to Claude Code)"
    }
}
if (-not $changesSettings) { return }

$hooksDir = Join-Path $env:USERPROFILE '.claude\hooks'
$toastScript = Join-Path $hooksDir 'Send-ClaudeToast.ps1'
$chimeScriptsDir = Join-Path $hooksDir 'chimeScripts'
$chimeScript = Join-Path $chimeScriptsDir 'Play-ClaudeChime.ps1'
$ledgerScriptsDir = Join-Path $hooksDir 'ledgerScripts'
$relayScript = Join-Path $ledgerScriptsDir 'Relay-PermissionRequest.ps1'
$lineageScript = Join-Path $ledgerScriptsDir 'Register-SessionLineage.ps1'
# The earlier, PreToolUse-based relay: removed on install, matched by script name.
$legacyRelayName = 'Relay-PreToolUse.ps1'
$settingsPath = Join-Path $env:USERPROFILE '.claude\settings.json'

if (-not $SkipToastHooks) {
    # 1. Copy the scripts
    New-Item -ItemType Directory -Force -Path $hooksDir | Out-Null
    Copy-Item -Path (Join-Path $PSScriptRoot 'scripts\*') -Destination $hooksDir -Force
    Write-Host "Copied scripts to $hooksDir"

    # 2. Register the claudecode:// protocol handler (HKCU, no admin needed)
    $vbsPath = Join-Path $hooksDir 'Open-ClaudeRepoWindow.vbs'
    $command = "wscript.exe `"$vbsPath`" `"%1`""

    New-Item -Path 'HKCU:\Software\Classes\claudecode' -Force | Out-Null
    Set-ItemProperty -Path 'HKCU:\Software\Classes\claudecode' -Name '(Default)' -Value 'URL:Claude Code Repo Protocol'
    Set-ItemProperty -Path 'HKCU:\Software\Classes\claudecode' -Name 'URL Protocol' -Value ''

    New-Item -Path 'HKCU:\Software\Classes\claudecode\shell\open\command' -Force | Out-Null
    Set-ItemProperty -Path 'HKCU:\Software\Classes\claudecode\shell\open\command' -Name '(Default)' -Value $command
    Write-Host 'Registered the claudecode:// protocol handler'
}

# 3. Merge the hooks into settings.json
if (Test-Path $settingsPath) {
    $settings = Get-Content $settingsPath -Raw | ConvertFrom-Json
} else {
    $settings = [PSCustomObject]@{}
}
if (-not $settings.PSObject.Properties['hooks']) {
    $settings | Add-Member -NotePropertyName 'hooks' -NotePropertyValue ([PSCustomObject]@{})
}

function Add-ToastHook {
    param($Settings, [string]$EventName, [string]$Title, [string]$BodyTemplate, [string]$ScriptPath)

    $command = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$ScriptPath`" -Title `"$Title`" -BodyTemplate `"$BodyTemplate`""

    if (-not $Settings.hooks.PSObject.Properties[$EventName]) {
        $Settings.hooks | Add-Member -NotePropertyName $EventName -NotePropertyValue @()
    }

    $alreadyInstalled = @($Settings.hooks.$EventName) | Where-Object {
        @($_.hooks) | Where-Object { $_.command -like '*Send-ClaudeToast.ps1*' -and $_.command -like "*$Title*" }
    }
    if ($alreadyInstalled) {
        Write-Host "$EventName hook for `"$Title`" already present, updating path"
        $alreadyInstalled[0].hooks[0].command = $command
        return
    }

    $newEntry = [PSCustomObject]@{
        matcher = ''
        hooks   = @([PSCustomObject]@{ type = 'command'; command = $command })
    }
    $Settings.hooks.$EventName = @($Settings.hooks.$EventName) + $newEntry
    Write-Host "Added $EventName hook for `"$Title`""
}

function Add-RelayHook {
    param($Settings, [string]$ScriptPath, [string]$Matcher, [int]$Timeout, [int]$Port)

    $command = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$ScriptPath`" -Port $Port"

    if (-not $Settings.hooks.PSObject.Properties['PermissionRequest']) {
        $Settings.hooks | Add-Member -NotePropertyName 'PermissionRequest' -NotePropertyValue @()
    }

    $alreadyInstalled = @($Settings.hooks.PermissionRequest) | Where-Object {
        @($_.hooks) | Where-Object { $_.command -like '*Relay-PermissionRequest.ps1*' }
    }
    if ($alreadyInstalled) {
        Write-Host 'PermissionRequest relay hook already present, updating path, port and timeout'
        $alreadyInstalled[0].hooks[0].command = $command
        $alreadyInstalled[0].hooks[0].timeout = $Timeout
        return
    }

    $newEntry = [PSCustomObject]@{
        matcher = $Matcher
        hooks   = @([PSCustomObject]@{ type = 'command'; command = $command; timeout = $Timeout })
    }
    $Settings.hooks.PermissionRequest = @($Settings.hooks.PermissionRequest) + $newEntry
    Write-Host 'Added PermissionRequest relay hook'
}

function Add-ChimeHook {
    param($Settings, [string]$EventName, [string]$Kind, [string]$ScriptPath)

    $command = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$ScriptPath`" -Kind $Kind"

    if (-not $Settings.hooks.PSObject.Properties[$EventName]) {
        $Settings.hooks | Add-Member -NotePropertyName $EventName -NotePropertyValue @()
    }

    $alreadyInstalled = @($Settings.hooks.$EventName) | Where-Object {
        @($_.hooks) | Where-Object { $_.command -like '*Play-ClaudeChime.ps1*' }
    }
    if ($alreadyInstalled) {
        Write-Host "$EventName chime hook already present, updating path"
        @($alreadyInstalled)[0].hooks[0].command = $command
        return
    }

    $newEntry = [PSCustomObject]@{
        matcher = ''
        hooks   = @([PSCustomObject]@{ type = 'command'; command = $command })
    }
    $Settings.hooks.$EventName = @($Settings.hooks.$EventName) + $newEntry
    Write-Host "Added $EventName chime hook"
}

function Add-LineageHook {
    param($Settings, [string]$ScriptPath, [string]$LinksPath)

    $command = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$ScriptPath`" -LinksFile `"$LinksPath`""

    if (-not $Settings.hooks.PSObject.Properties['SessionStart']) {
        $Settings.hooks | Add-Member -NotePropertyName 'SessionStart' -NotePropertyValue @()
    }

    $alreadyInstalled = @($Settings.hooks.SessionStart) | Where-Object {
        @($_.hooks) | Where-Object { $_.command -like '*Register-SessionLineage.ps1*' }
    }
    if ($alreadyInstalled) {
        Write-Host 'SessionStart lineage hook already present, updating path and links file'
        @($alreadyInstalled)[0].hooks[0].command = $command
        return
    }

    $newEntry = [PSCustomObject]@{
        matcher = ''
        hooks   = @([PSCustomObject]@{ type = 'command'; command = $command })
    }
    $Settings.hooks.SessionStart = @($Settings.hooks.SessionStart) + $newEntry
    Write-Host 'Added SessionStart lineage hook'
}

# Drops the earlier PreToolUse relay entry (other PreToolUse hooks stay), and the whole PreToolUse key
# if that leaves it empty.
function Remove-LegacyRelayHook {
    param($Settings, [string]$ScriptName)

    if (-not $Settings.hooks.PSObject.Properties['PreToolUse']) { return }
    $all = @($Settings.hooks.PreToolUse)
    $kept = @($all | Where-Object {
        -not (@($_.hooks) | Where-Object { $_.command -like "*$ScriptName*" })
    })
    if ($kept.Count -eq $all.Count) { return }
    if ($kept.Count -gt 0) {
        $Settings.hooks.PreToolUse = $kept
    } else {
        $Settings.hooks.PSObject.Properties.Remove('PreToolUse')
    }
    Write-Host 'Removed the earlier PreToolUse relay hook'
}

if (-not $SkipToastHooks) {
    Add-ToastHook -Settings $settings -EventName 'Notification' -Title 'Claude Code Alert' -BodyTemplate 'Waiting for input in {0}!' -ScriptPath $toastScript
    Add-ToastHook -Settings $settings -EventName 'Stop' -Title 'Claude Code Done' -BodyTemplate 'Finished task in {0}!' -ScriptPath $toastScript
}

if ($IncludeChimes) {
    New-Item -ItemType Directory -Force -Path $chimeScriptsDir | Out-Null
    Copy-Item -Path (Join-Path $PSScriptRoot 'chimeScripts\*') -Destination $chimeScriptsDir -Force
    Write-Host "Copied chime scripts to $chimeScriptsDir"
    Add-ChimeHook -Settings $settings -EventName 'Stop' -Kind 'done' -ScriptPath $chimeScript
    Add-ChimeHook -Settings $settings -EventName 'Notification' -Kind 'needs-input' -ScriptPath $chimeScript
}

if ($IncludeSessionControl) {
    New-Item -ItemType Directory -Force -Path $ledgerScriptsDir | Out-Null
    Copy-Item -Path (Join-Path $PSScriptRoot 'ledgerScripts\*') -Destination $ledgerScriptsDir -Force
    Write-Host "Copied session-control scripts to $ledgerScriptsDir"
    $legacyScript = Join-Path $ledgerScriptsDir $legacyRelayName
    if (Test-Path $legacyScript) { Remove-Item -Path $legacyScript -Force }
    Remove-LegacyRelayHook -Settings $settings -ScriptName $legacyRelayName
    $relayPort = Resolve-BackendPort -RepoRoot $repoRoot -Explicit $BackendPort
    Add-RelayHook -Settings $settings -ScriptPath $relayScript -Matcher $relayMatcher -Timeout $relayHookTimeout -Port $relayPort
    Write-Host "Relay hook will talk to the Ledger API on port $relayPort (Start-Ledger.ps1 offers to re-run this install if the backend port changes)"
}

if ($IncludeLineage) {
    New-Item -ItemType Directory -Force -Path $ledgerScriptsDir | Out-Null
    # Just its own script: the folder is shared with the relay hook, which has its own install and removal.
    Copy-Item -Path (Join-Path $PSScriptRoot 'ledgerScripts\Register-SessionLineage.ps1') -Destination $ledgerScriptsDir -Force
    Write-Host "Copied the lineage script to $ledgerScriptsDir"
    $linksPath = if ($LinksFile) { $LinksFile } else { Join-Path (Get-LedgerHistoryDir -Root $repoRoot) 'session-links.jsonl' }
    Add-LineageHook -Settings $settings -ScriptPath $lineageScript -LinksPath $linksPath
    Write-Host "Lineage hook will record links in $linksPath (it adds one PowerShell start to every session start)"
}

New-Item -ItemType Directory -Force -Path (Split-Path $settingsPath) | Out-Null
$settings | ConvertTo-Json -Depth 10 | Set-Content -Path $settingsPath -Encoding utf8
Write-Host "Updated $settingsPath"

if ($SkipToastHooks) {
    Write-Host "`nDone. See README.md's chime and session-control sections to verify."
} else {
    Write-Host "`nDone. Run the tests in README.md to verify (BurntToast module must already be installed)."
}
