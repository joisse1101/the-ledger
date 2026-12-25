<#
.SYNOPSIS
Reverses Install-ClaudeHooks.ps1: removes the toast hooks and, optionally, the Ledger relay hook.

.DESCRIPTION
By default this removes the Notification/Stop hook entries referencing Send-ClaudeToast.ps1 from
settings.json, removes the claudecode:// protocol handler, and deletes the files that Install put
in %USERPROFILE%\.claude\hooks (only the files listed in .\scripts, in case that folder holds
other, unrelated hook scripts too).

With -IncludeSessionControl it also removes the optional Ledger relay hook: the PermissionRequest
entry referencing Relay-PermissionRequest.ps1, the earlier PreToolUse relay entry if one is still
there (other hooks under either event are left alone), and the installed ledgerScripts folder.

.PARAMETER IncludeSessionControl
Also remove the optional Ledger relay hook (PermissionRequest).

.PARAMETER IncludeChimes
Also remove the optional chime hooks: the Stop and Notification entries referencing
Play-ClaudeChime.ps1 (other hooks under either event are left alone) and the installed chimeScripts
folder, including its state files and any AFK flag.

.PARAMETER IncludeLineage
Also remove the optional lineage hook: the SessionStart entry referencing Register-SessionLineage.ps1
(other SessionStart hooks are left alone) and its installed script. The links file it wrote is left in
place, because it is the dashboard's record of which session started which.

.PARAMETER IncludeHandoverCommand
Also remove the optional /handover command: %USERPROFILE%\.claude\skills\handover\SKILL.md, only when
it is the Ledger's, and the folders that leaves empty. Other skills stay. Alone, with -SkipToastHooks,
it does not touch settings.json.

.PARAMETER SkipToastHooks
Leave the toast hooks alone: don't touch the toast Notification/Stop hooks, the claudecode:// handler,
or the toast scripts. Combine with -IncludeSessionControl, -IncludeChimes and/or -IncludeLineage and/or
-IncludeHandoverCommand to remove only those. Does nothing on its own.

.PARAMETER Help
Show this help and exit (-h works too).

.EXAMPLE
.\Uninstall-ClaudeHooks.ps1
Removes the toast hooks only.

.EXAMPLE
.\Uninstall-ClaudeHooks.ps1 -IncludeSessionControl
Removes the toast hooks and the relay hook.

.EXAMPLE
.\Uninstall-ClaudeHooks.ps1 -IncludeSessionControl -SkipToastHooks
Removes only the relay hook, leaving the toast hooks installed.

.EXAMPLE
.\Uninstall-ClaudeHooks.ps1 -IncludeChimes -SkipToastHooks
Removes only the chime hooks, leaving the toast hooks installed.
#>
param(
    [switch]$IncludeSessionControl,
    [switch]$IncludeChimes,
    [switch]$IncludeLineage,
    [switch]$IncludeHandoverCommand,
    [switch]$SkipToastHooks,
    [switch]$Help
)

$ErrorActionPreference = 'Stop'

if ($Help) {
    Get-Help $PSCommandPath -Detailed
    return
}

. (Join-Path (Split-Path $PSScriptRoot -Parent) 'scripts\Ledger-Common.ps1')

$changesSettings = (-not $SkipToastHooks) -or $IncludeSessionControl -or $IncludeChimes -or $IncludeLineage
if (-not $changesSettings -and -not $IncludeHandoverCommand) {
    Write-Host 'Nothing to uninstall: -SkipToastHooks without -IncludeSessionControl, -IncludeChimes, -IncludeLineage or -IncludeHandoverCommand.'
    return
}

if ($IncludeHandoverCommand) {
    $skillPath = Get-HandoverSkillPath
    if (Test-LedgerSkillFile -Path $skillPath) {
        Remove-Item -LiteralPath $skillPath -Force
        Write-Host "Removed the /handover command from $skillPath"
        # The skill's own folder, then the skills folder, each only when nothing else is in it.
        $skillDir = Split-Path $skillPath
        foreach ($folder in $skillDir, (Split-Path $skillDir)) {
            if (-not (Get-ChildItem -LiteralPath $folder -Force)) { Remove-Item -LiteralPath $folder -Force }
        }
    } else {
        Write-Host "No /handover command of the Ledger's at $skillPath, skipping"
    }
}
if (-not $changesSettings) { return }

$hooksDir = Join-Path $env:USERPROFILE '.claude\hooks'
$chimeScriptsDir = Join-Path $hooksDir 'chimeScripts'
$ledgerScriptsDir = Join-Path $hooksDir 'ledgerScripts'
$lineageScriptName = 'Register-SessionLineage.ps1'
$settingsPath = Join-Path $env:USERPROFILE '.claude\settings.json'

# 1. Remove the hook entries from settings.json
if (Test-Path $settingsPath) {
    $settings = Get-Content $settingsPath -Raw | ConvertFrom-Json
    if ($settings.PSObject.Properties['hooks']) {
        if (-not $SkipToastHooks) {
            foreach ($eventName in 'Notification', 'Stop') {
                if ($settings.hooks.PSObject.Properties[$eventName]) {
                    $kept = @($settings.hooks.$eventName) | Where-Object {
                        -not (@($_.hooks) | Where-Object { $_.command -like '*Send-ClaudeToast.ps1*' })
                    }
                    $settings.hooks.$eventName = @($kept)
                }
            }
            Write-Host "Removed toast hooks from $settingsPath"
        }
        if ($IncludeChimes) {
            foreach ($eventName in 'Stop', 'Notification') {
                if (-not $settings.hooks.PSObject.Properties[$eventName]) { continue }
                $kept = @(@($settings.hooks.$eventName) | Where-Object {
                    -not (@($_.hooks) | Where-Object { $_.command -like '*Play-ClaudeChime.ps1*' })
                })
                if ($kept.Count -gt 0) {
                    $settings.hooks.$eventName = $kept
                } else {
                    $settings.hooks.PSObject.Properties.Remove($eventName)
                }
            }
            Write-Host "Removed the chime hooks from $settingsPath"
        }
        if ($IncludeLineage -and $settings.hooks.PSObject.Properties['SessionStart']) {
            $kept = @(@($settings.hooks.SessionStart) | Where-Object {
                -not (@($_.hooks) | Where-Object { $_.command -like "*$lineageScriptName*" })
            })
            if ($kept.Count -gt 0) {
                $settings.hooks.SessionStart = $kept
            } else {
                $settings.hooks.PSObject.Properties.Remove('SessionStart')
            }
            Write-Host "Removed the lineage hook from $settingsPath"
        }
        if ($IncludeSessionControl) {
            # PermissionRequest is the current relay; PreToolUse is the earlier one, which may still be
            # installed on a machine that never re-ran the installer.
            foreach ($relay in @(
                @{ Event = 'PermissionRequest'; Script = 'Relay-PermissionRequest.ps1' },
                @{ Event = 'PreToolUse'; Script = 'Relay-PreToolUse.ps1' }
            )) {
                if (-not $settings.hooks.PSObject.Properties[$relay.Event]) { continue }
                $kept = @(@($settings.hooks.($relay.Event)) | Where-Object {
                    -not (@($_.hooks) | Where-Object { $_.command -like "*$($relay.Script)*" })
                })
                if ($kept.Count -gt 0) {
                    $settings.hooks.($relay.Event) = $kept
                } else {
                    $settings.hooks.PSObject.Properties.Remove($relay.Event)
                }
            }
            Write-Host "Removed the relay hook from $settingsPath"
        }
        $settings | ConvertTo-Json -Depth 10 | Set-Content -Path $settingsPath -Encoding utf8
    }
} else {
    Write-Host "$settingsPath not found, skipping"
}

if (-not $SkipToastHooks) {
    # 2. Remove the claudecode:// protocol handler
    if (Test-Path 'HKCU:\Software\Classes\claudecode') {
        Remove-Item -Path 'HKCU:\Software\Classes\claudecode' -Recurse -Force
        Write-Host 'Removed the claudecode:// protocol handler'
    } else {
        Write-Host 'claudecode:// protocol handler not registered, skipping'
    }

    # 3. Delete just the installed files (not the whole folder, in case other
    #    unrelated hook scripts live there too)
    foreach ($file in Get-ChildItem -Path (Join-Path $PSScriptRoot 'scripts') -File) {
        $path = Join-Path $hooksDir $file.Name
        if (Test-Path $path) {
            Remove-Item -Path $path -Force
        }
    }
    Write-Host "Removed the hook scripts from $hooksDir"
}

# 4a. Delete the chime folder (it only holds what Install copied, plus the state files and AFK flag)
if ($IncludeChimes) {
    if (Test-Path $chimeScriptsDir) {
        Remove-Item -Path $chimeScriptsDir -Recurse -Force
        Write-Host "Removed the chime scripts and state from $chimeScriptsDir"
    } else {
        Write-Host "$chimeScriptsDir not found, skipping"
    }
}

# 4b. Delete the relay hook's own folder (it only ever holds what Install copied there). The lineage
#     hook's script lives in the same folder: it stays when the lineage hook is still registered, so
#     removing the relay never breaks it.
$lineageScript = Join-Path $ledgerScriptsDir $lineageScriptName
$lineageStays = (-not $IncludeLineage) -and (Test-Path $lineageScript) -and (Test-Path $settingsPath) -and
    ((Get-Content $settingsPath -Raw) -like "*$lineageScriptName*")
if ($IncludeSessionControl) {
    if ($lineageStays) {
        Get-ChildItem -Path $ledgerScriptsDir -Force | Where-Object { $_.Name -ne $lineageScriptName } |
            Remove-Item -Recurse -Force
        Write-Host "Removed the session-control scripts from $ledgerScriptsDir (the lineage hook's script stays)"
    } elseif (Test-Path $ledgerScriptsDir) {
        Remove-Item -Path $ledgerScriptsDir -Recurse -Force
        Write-Host "Removed the session-control scripts from $ledgerScriptsDir"
    } else {
        Write-Host "$ledgerScriptsDir not found, skipping"
    }
}

# 4c. Delete the lineage script (the links file it wrote is not touched), and its folder when empty.
if ($IncludeLineage) {
    if (Test-Path $lineageScript) {
        Remove-Item -Path $lineageScript -Force
        Write-Host "Removed the lineage script from $ledgerScriptsDir"
    }
    if ((Test-Path $ledgerScriptsDir) -and -not (Get-ChildItem -Path $ledgerScriptsDir -Force)) {
        Remove-Item -Path $ledgerScriptsDir -Force
    }
}

if ((Test-Path $hooksDir) -and -not (Get-ChildItem -Path $hooksDir -Force)) {
    Remove-Item -Path $hooksDir -Force
    Write-Host "$hooksDir was empty, removed it too"
}

Write-Host "`nDone."
