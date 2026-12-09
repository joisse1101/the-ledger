<#
.SYNOPSIS
Installs the Ledger's stable copy from a release package, and sets up its optional extras on this
machine, explaining each before it changes anything.

.DESCRIPTION
Run once after cloning (and again whenever you want to change what is installed). It offers, one at
a time: the desktop widget shortcut (and, separately, starting it at sign-in), the chime hooks, the
toast hooks, the relay hook, the lineage hook and the daily history backup task. Before each question it says what the extra does, what
it changes on the machine and what declining means. It installs only what you accept, then prints
what it did.

Installing a release: -Release <zip|folder> installs that release package as the stable copy; running
this script from an extracted package does the same with no argument. The stable home is
LEDGER_STABLE_HOME, or %LOCALAPPDATA%\Ledger. The steps are: check the package's ledger-release.json
(version present and usable as a folder name), stop the running stable copy, put the package in
<stable home>\app\<version>, install its backend environment and widget packages there, then point
the app\current junction at it, keep the previous version (app\previous.txt names it), delete older
ones, offer the data import, start the stable copy and continue with the extras below. When anything
before the switch fails, the new folder is deleted, the old version is still current, it is
restarted and the exit code is 1. Installing the version that is already current rebuilds it in place.
-Rollback switches back to the kept previous version (and, run again, forward again); with none kept
it says so, changes nothing and exits 1.

On the first install, when <stable home>\data holds no data, -ImportDataFrom <checkout> copies that
checkout's api\.ledger and api\.history there (a copy; the checkout is not changed). With a console
and no -ImportDataFrom you are asked for a folder. With -Yes or no console, nothing is imported unless
-ImportDataFrom is given. A data folder that holds data is never touched.

When a stable copy is installed and this script runs from a checkout with no -Release, the extras are
set up by the stable copy's own installer (<stable home>\app\current\Install-Ledger.ps1), so the
shortcut, startup entry, backup task, relay hook and lineage hook always target the stable copy. They
point through the app\current junction, so they follow upgrades and rollbacks without being
reinstalled. The lineage hook records its links in the stable copy's history folder.

Before installing, it warns when a backend started from a checkout holds a port in 8501-8509.

It first checks that Python and Node are installed and stops with the download pages if not. Then it
asks every question, then installs what was accepted, so you can stop (Ctrl+C) before anything changes.
Accepting the shortcut also installs the widget's packages (and the backend's environment) first, so
the shortcut's first launch, which shows no window while it prepares, is not slow or silently broken.
If the relay hook is already installed, you are offered a reinstall instead of a first install: that
updates the backend port it uses.

Each extra is installed by its own script (widget\Install-WidgetShortcut.ps1,
hooks\Install-ClaudeHooks.ps1 (chimes, toasts and relay each get their own call), hooks\ledgerScripts\Install-HistoryBackupTask.ps1), which asks nothing
itself. Running this again is safe: shortcuts, hook entries and the scheduled task are updated in
place, never duplicated.

With no console to ask on (a scheduled or piped run), an extra that is not pre-answered is skipped.
Pre-answer with the per-extra switches below, or -Yes for all of them.

.PARAMETER Release
A release package to install as the stable copy: a zip, or an extracted folder, that has
ledger-release.json at its root (see scripts\build_release.py).

.PARAMETER Rollback
Switch the stable copy back to the kept previous version.

.PARAMETER ImportDataFrom
A checkout whose api\.ledger and api\.history are copied into the stable copy's empty data folder.

.PARAMETER StubsFile
Test only. A script dot-sourced after the helpers, so a test can replace Invoke-StableStop,
Invoke-StableStart, Invoke-InstallerDependencyRepair, Get-CheckoutBackendPorts and Read-ImportSource.

.PARAMETER Shortcut
'ask' (default), 'yes' or 'no': the desktop shortcut that starts the widget and the backend it needs.

.PARAMETER Autostart
'ask' (default), 'yes' or 'no': also start the widget at sign-in. Only offered with the shortcut.

.PARAMETER ChimeHooks
'ask' (default), 'yes' or 'no': a sound when a Claude Code session finishes or needs input while you
are away. Independent of the toast hooks.

.PARAMETER ToastHooks
'ask' (default), 'yes' or 'no': the Windows toast notifications for Claude Code.

.PARAMETER RelayHook
'ask' (default), 'yes' or 'no': answer a session's blocking prompts from the dashboard.

.PARAMETER LineageHook
'ask' (default), 'yes' or 'no': the session-start hook that lets the dashboard show which session
started which. It records its links in the history folder of the copy the extras target, so the stable
copy's when one is installed.

.PARAMETER BackupTask
'ask' (default), 'yes' or 'no': the daily history backup scheduled task.

.PARAMETER Yes
Answer yes to every extra that was not pre-answered.

.PARAMETER BackendPort
Backend port to bake into the relay hook. Default: chosen the way Start-Ledger.ps1 chooses it for the
copy the extras target (.env, then the saved port, then the first free one in the copy's range).

.PARAMETER DesktopPath
Folder for the desktop shortcut. Default: your Desktop. The tests point it at a throwaway folder.

.PARAMETER StartupPath
Folder for the sign-in shortcut. Default: your Startup folder. The tests point it at a throwaway
folder.

.PARAMETER TaskName
Name of the backup scheduled task. Default 'Ledger History Backup'. The tests use a throwaway name.

.PARAMETER Help
Show this help and exit (-h works too).

.EXAMPLE
.\Install-Ledger.ps1
Walk through each extra and answer as you go.

.EXAMPLE
.\Install-Ledger.ps1 -Shortcut yes -Autostart no -ChimeHooks no -ToastHooks no -RelayHook no -BackupTask yes
Unattended: the shortcut and the backup task only.

.LINK
.\Start-Ledger.ps1 starts the app; .\Stop-Ledger.ps1 stops it.
#>

param(
    [ValidateSet('ask', 'yes', 'no')][string]$Shortcut = 'ask',
    [ValidateSet('ask', 'yes', 'no')][string]$Autostart = 'ask',
    [ValidateSet('ask', 'yes', 'no')][string]$ChimeHooks = 'ask',
    [ValidateSet('ask', 'yes', 'no')][string]$ToastHooks = 'ask',
    [ValidateSet('ask', 'yes', 'no')][string]$RelayHook = 'ask',
    [ValidateSet('ask', 'yes', 'no')][string]$LineageHook = 'ask',
    [ValidateSet('ask', 'yes', 'no')][string]$BackupTask = 'ask',
    [switch]$Yes,
    [string]$Release,
    [switch]$Rollback,
    [string]$ImportDataFrom,
    [string]$StubsFile,
    [int]$BackendPort,
    [string]$DesktopPath,
    [string]$StartupPath,
    [string]$TaskName = 'Ledger History Backup',
    [switch]$Help
)

$ErrorActionPreference = 'Stop'

if ($Help) {
    Get-Help $PSCommandPath -Detailed
    return
}

. (Join-Path $PSScriptRoot 'scripts\Ledger-Common.ps1')

# --- Release install: where things live ---------------------------------------------------------

$script:StableHome = Get-LedgerStableHome
$script:AppDir = Join-Path $script:StableHome 'app'
$script:CurrentLink = Join-Path $script:AppDir 'current'
$script:PreviousFile = Join-Path $script:AppDir 'previous.txt'
$script:DataDir = Join-Path $script:StableHome 'data'
$script:StableStartTimeout = 180
# A version names a folder, so it follows the release build's rule (scripts\build_release.py) and
# may not end in a dot (Windows drops it).
$script:VersionPattern = '^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9_-])?$'
# What the data import copies, and what it leaves behind (a live host's pid and secret, and its log, are not data).
$script:ImportFolders = @('.ledger', '.history')
$script:ImportSkip = @('terminal-host.json', 'terminal-host.log', 'terminal-host.log.1')

function Stop-Install {
    # Says what failed and ends the run with a failure code.
    param([string]$Message)
    Write-Host "ERROR: $Message"
    exit 1
}

function Test-PathUnder {
    param([string]$Path, [string]$Folder)
    $full = [IO.Path]::GetFullPath($Path).TrimEnd('\') + '\'
    $root = [IO.Path]::GetFullPath($Folder).TrimEnd('\') + '\'
    return $full.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)
}

# --- Seams: the parts a test replaces through -StubsFile ----------------------------------------

function Invoke-StableStop {
    # Stops the stable copy through its own Stop-Ledger.ps1 (which reads the run file in the stable
    # home), then closes a widget that a shortcut started, which has no recorded PID.
    param([string]$Current)
    & (Join-Path $Current 'Stop-Ledger.ps1') | Out-Host
    foreach ($widget in @(Get-RunningWidget -WidgetDir ($script:AppDir + '\'))) {
        Write-Host "Closing the stable widget (PID $($widget.ProcessId))..."
        & taskkill.exe /PID $widget.ProcessId /T /F | Out-Null
    }
}

function Invoke-StableStart {
    # Starts the stable copy; $true when its Start-Ledger.ps1 reported success.
    param([string]$Current)
    $global:LASTEXITCODE = 0
    & (Join-Path $Current 'Start-Ledger.ps1') -Yes:$Yes | Out-Host
    return ($global:LASTEXITCODE -eq 0)
}

function Invoke-InstallerDependencyRepair {
    param([string]$RepoRoot, [string[]]$Component)
    Invoke-DependencyRepair -RepoRoot $RepoRoot -Component $Component
}

function Get-CheckoutBackendPorts {
    # Ports in the stable range where a Ledger backend answers that is not the stable copy's. A backend
    # that reports no role (one from before roles existed) counts as a checkout's.
    $found = @()
    foreach ($port in $script:LedgerStablePortRange) {
        try {
            $meta = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/meta" -TimeoutSec 2
        } catch {
            continue
        }
        if (-not ($meta.PSObject.Properties['remote_mode'] -and $meta.PSObject.Properties['refreshed_at'])) { continue }
        $isStable = $meta.PSObject.Properties['instance'] -and $meta.instance -and ($meta.instance.role -eq 'stable')
        if (-not $isStable) { $found += $port }
    }
    return $found
}

function Read-ImportSource {
    # Asks for the checkout to import from; an empty answer means none.
    return (Read-Host 'Copy your history and settings from a checkout? Enter its folder (empty to skip)')
}

if ($StubsFile) { . $StubsFile }

# --- Release install: the pieces ----------------------------------------------------------------

function Test-ReleaseFolder {
    param([string]$Folder)
    return (Test-Path -LiteralPath (Join-Path $Folder $script:LedgerManifestName) -PathType Leaf)
}

function Get-VersionFolderState {
    # The version a folder under app\ holds, or $null when it is no release (a missing or broken link).
    param([string]$Folder)
    $file = Join-Path $Folder $script:LedgerManifestName
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { return $null }
    try {
        return ([string](Get-Content -LiteralPath $file -Raw | ConvertFrom-Json).version)
    } catch {
        return $null
    }
}

function Get-CurrentVersion { return (Get-VersionFolderState -Folder $script:CurrentLink) }

function Get-PreviousVersion {
    # The kept previous version from app\previous.txt, only while its folder is still a release.
    if (-not (Test-Path -LiteralPath $script:PreviousFile)) { return $null }
    $version = (Get-Content -LiteralPath $script:PreviousFile -Raw).Trim()
    if ($version -notmatch $script:VersionPattern -or $version -eq 'current') { return $null }
    if (-not (Test-ReleaseFolder -Folder (Join-Path $script:AppDir $version))) { return $null }
    return $version
}

function Read-PackageManifest {
    # The manifest of a zip or an extracted folder, checked: it exists, parses and has a version that
    # is safe as a folder name. Reads the zip in place, so nothing is changed before the check passes.
    param([string]$Source)
    if (Test-Path -LiteralPath $Source -PathType Container) {
        $file = Join-Path $Source $script:LedgerManifestName
        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
            throw "The package folder has no $($script:LedgerManifestName) at its root: $Source"
        }
        $json = Get-Content -LiteralPath $file -Raw
    } elseif (Test-Path -LiteralPath $Source -PathType Leaf) {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Source).ProviderPath)
        try {
            $entry = $zip.GetEntry($script:LedgerManifestName)
            if (-not $entry) { throw "The package has no $($script:LedgerManifestName) at its root: $Source" }
            $reader = New-Object IO.StreamReader($entry.Open())
            try { $json = $reader.ReadToEnd() } finally { $reader.Dispose() }
        } finally {
            $zip.Dispose()
        }
    } else {
        throw "No release package at $Source"
    }
    try {
        $manifest = $json | ConvertFrom-Json
    } catch {
        throw "$($script:LedgerManifestName) is not valid JSON: $($_.Exception.Message)"
    }
    $version = if ($manifest.PSObject.Properties['version']) { [string]$manifest.version } else { '' }
    if (-not $version) { throw "$($script:LedgerManifestName) has no version." }
    if ($version -notmatch $script:VersionPattern -or $version -eq 'current') {
        throw "The version '$version' cannot be used as a folder name: use letters, digits, '.', '_' and '-' only."
    }
    return $manifest
}

function Remove-VersionFolder {
    # Deletes one version folder under app\; refuses anything else, so a bad name never reaches Remove-Item.
    param([string]$Folder)
    $name = Split-Path $Folder -Leaf
    $parent = Split-Path $Folder -Parent
    if (($parent.TrimEnd('\') -ne $script:AppDir.TrimEnd('\')) -or ($name -eq 'current') -or ($name -notmatch $script:VersionPattern)) {
        throw "Refusing to delete $Folder."
    }
    if (Test-Path -LiteralPath $Folder) { Remove-Item -LiteralPath $Folder -Recurse -Force }
}

function Set-CurrentLink {
    # Points app\current at a version folder. Deleting a junction removes the link only, never its target.
    param([string]$Target)
    if (Get-Item -LiteralPath $script:CurrentLink -Force -ErrorAction SilentlyContinue) {
        [IO.Directory]::Delete($script:CurrentLink)
    }
    New-Item -ItemType Junction -Path $script:CurrentLink -Value $Target | Out-Null
}

function Set-PreviousVersion {
    param([string]$Version)
    Set-Content -LiteralPath $script:PreviousFile -Value $Version -Encoding ascii
}

function Remove-OldVersions {
    # Keeps the folders named and deletes every other release folder under app\.
    param([string[]]$Keep)
    foreach ($folder in @(Get-ChildItem -LiteralPath $script:AppDir -Directory -Force)) {
        if ($folder.Name -eq 'current' -or $folder.Name -in $Keep) { continue }
        if (Test-ReleaseFolder -Folder $folder.FullName) {
            Write-Host "Removing the old version $($folder.Name)..."
            Remove-VersionFolder -Folder $folder.FullName
        }
    }
}

function Expand-Package {
    param([string]$Source, [string]$Target)
    New-Item -ItemType Directory -Force -Path $Target | Out-Null
    if (Test-Path -LiteralPath $Source -PathType Container) {
        Copy-Item -Path (Join-Path $Source '*') -Destination $Target -Recurse -Force
    } else {
        [IO.Compression.ZipFile]::ExtractToDirectory((Resolve-Path -LiteralPath $Source).ProviderPath, $Target)
    }
}

function Test-DataEmpty {
    # True when the data folder holds no file in .ledger or .history (or does not exist yet).
    foreach ($name in $script:ImportFolders) {
        $folder = Join-Path $script:DataDir $name
        if ((Test-Path -LiteralPath $folder) -and @(Get-ChildItem -LiteralPath $folder -Recurse -File -Force).Count -gt 0) { return $false }
    }
    return $true
}

function Import-CheckoutData {
    # On a first install with an empty data folder: copies <checkout>\api\.ledger and .history into it.
    # The source is only read. With no -ImportDataFrom a console is asked; -Yes or no console imports nothing.
    if (-not (Test-DataEmpty)) { return }
    $source = $ImportDataFrom
    if (-not $source -and -not $Yes -and (Test-InteractiveConsole)) { $source = Read-ImportSource }
    if (-not $source) { return }
    $apiDir = Join-Path $source 'api'
    $present = @($script:ImportFolders | Where-Object { Test-Path -LiteralPath (Join-Path $apiDir $_) -PathType Container })
    if ($present.Count -eq 0) {
        Write-Host "Nothing to import: $apiDir has no .ledger or .history folder."
        return
    }
    foreach ($name in $present) {
        $target = Join-Path $script:DataDir $name
        New-Item -ItemType Directory -Force -Path $target | Out-Null
        Get-ChildItem -LiteralPath (Join-Path $apiDir $name) -Force |
            Where-Object { $_.Name -notin $script:ImportSkip } |
            Copy-Item -Destination $target -Recurse -Force
    }
    Write-Host "Copied $($present -join ' and ') from $apiDir to $script:DataDir (the originals are unchanged)."
}

function Restore-AfterFailedInstall {
    # An install that failed after the old copy was stopped: put the old copy back in use and say so.
    param([string]$Target, [string]$OldVersion, [bool]$SameAsCurrent, [string]$Version)
    if (-not $SameAsCurrent) {
        Remove-VersionFolder -Folder $Target
        if ($OldVersion) {
            Write-Host "Version $Version was not installed; $OldVersion is still current. Restarting it..."
            [void](Invoke-StableStart -Current $script:CurrentLink)
        }
        return
    }
    # The same version was rebuilt in place, so the folder current points at is the broken one.
    $previous = Get-PreviousVersion
    if ($previous) {
        Set-CurrentLink -Target (Join-Path $script:AppDir $previous)
        Remove-VersionFolder -Folder $Target
        Remove-Item -LiteralPath $script:PreviousFile -Force
        Write-Host "The rebuild of $Version failed, so $previous is current again. Restarting it..."
        [void](Invoke-StableStart -Current $script:CurrentLink)
    } else {
        Write-Host "The rebuild of $Version failed and there is no previous version to go back to. Run the installer again once the problem is fixed."
    }
}

function Install-ReleasePackage {
    # Steps 1 to 8 of the install (see the help text). Returns after the new version is current and started.
    param([string]$Source)
    if (Test-PathUnder -Path $Source -Folder $script:AppDir) { Stop-Install "The package is inside the stable home's app folder: $Source" }

    try {
        $manifest = Read-PackageManifest -Source $Source
    } catch {
        Stop-Install "$($_.Exception.Message) Nothing was changed."
    }
    $version = [string]$manifest.version
    $target = Join-Path $script:AppDir $version
    $oldVersion = Get-CurrentVersion
    $sameAsCurrent = [bool]($oldVersion -and ($oldVersion -eq $version))

    $ports = @(Get-CheckoutBackendPorts)
    if ($ports.Count -gt 0) {
        Write-Host "WARNING: a backend started from a checkout is running on port $($ports -join ', '), inside the stable range 8501-8509."
        Write-Host "         Stop it first (Stop-Ledger.ps1 in that checkout), or the stable copy may not get its usual port."
    }

    Write-Host "Installing version $version into $target..."
    if ($oldVersion) {
        Write-Host "Stopping the stable copy ($oldVersion)..."
        try {
            Invoke-StableStop -Current $script:CurrentLink
        } catch {
            Stop-Install "Could not stop the stable copy: $($_.Exception.Message) Nothing was changed."
        }
    }

    try {
        Remove-VersionFolder -Folder $target
        Expand-Package -Source $Source -Target $target
        Write-Host "Checking dependencies (api, widget)..."
        Invoke-InstallerDependencyRepair -RepoRoot $target -Component @('api', 'widget')
    } catch {
        Write-Host "ERROR: $($_.Exception.Message)"
        Restore-AfterFailedInstall -Target $target -OldVersion $oldVersion -SameAsCurrent $sameAsCurrent -Version $version
        Write-Host "Nothing was switched to $version."
        exit 1
    }

    if ($oldVersion -and -not $sameAsCurrent) { Set-PreviousVersion -Version $oldVersion }
    Set-CurrentLink -Target $target
    Remove-OldVersions -Keep @($version, (Get-PreviousVersion))
    Write-Host "Version $version is current."

    Import-CheckoutData

    Write-Host "Starting the stable copy..."
    if (-not (Invoke-StableStart -Current $script:CurrentLink)) {
        Write-Host "WARNING: the stable copy did not start cleanly. Start it with $script:CurrentLink\Start-Ledger.ps1 to see why."
        $script:StartFailed = $true
    }
}

function Invoke-Rollback {
    # Swaps app\current and the kept previous version. Changes nothing when there is none.
    $current = Get-CurrentVersion
    $previous = Get-PreviousVersion
    if (-not $current) { Stop-Install "No stable copy is installed in $script:StableHome, so there is nothing to roll back." }
    if (-not $previous -or $previous -eq $current) {
        Stop-Install "There is no previous version to roll back to ($current is the only version installed). Nothing was changed."
    }
    Write-Host "Rolling back from $current to $previous..."
    Write-Host "Stopping the stable copy ($current)..."
    Invoke-StableStop -Current $script:CurrentLink
    Set-CurrentLink -Target (Join-Path $script:AppDir $previous)
    Set-PreviousVersion -Version $current
    Write-Host "Version $previous is current; $current is kept, so running the rollback again goes forward."
    Write-Host "Starting the stable copy..."
    if (-not (Invoke-StableStart -Current $script:CurrentLink)) {
        Write-Host "WARNING: the stable copy did not start cleanly. Start it with $script:CurrentLink\Start-Ledger.ps1 to see why."
        exit 1
    }
}

# --- What this run is ---------------------------------------------------------------------------

$script:StartFailed = $false
$ownRole = Get-LedgerRole -Root $PSScriptRoot
$runsFromStableHome = Test-PathUnder -Path $PSScriptRoot -Folder $script:AppDir
$runsFromPackage = ($ownRole -eq 'stable') -and -not $runsFromStableHome
$installing = [bool]$Release -or $runsFromPackage

# A checkout hands the extras to the stable copy, so they always target it.
if (-not $installing -and -not $Rollback -and ($ownRole -eq 'dev') -and (Test-LedgerStableInstalled)) {
    Write-Host "A stable copy is installed in $script:StableHome, so its installer sets up the extras for it."
    $forward = @{}
    foreach ($name in $PSBoundParameters.Keys) {
        if ($name -ne 'ImportDataFrom') { $forward[$name] = $PSBoundParameters[$name] }
    }
    & (Join-Path $script:CurrentLink 'Install-Ledger.ps1') @forward
    exit $LASTEXITCODE
}

if (-not (Test-Prerequisites)) { exit 1 }

if ($Rollback) {
    Invoke-Rollback
    exit 0
}

if ($installing) {
    $source = if ($Release) { $Release } else { $PSScriptRoot }
    Install-ReleasePackage -Source $source
}

# The extras run from app\current, so their shortcuts, task and hook point through the junction.
$extrasRoot = if ($installing -or $runsFromStableHome) { $script:CurrentLink } else { $PSScriptRoot }

function Get-Mode {
    param([string]$Mode)
    if ($Yes -and $Mode -eq 'ask') { return 'yes' }
    return $Mode
}

function Read-ExtraChoice {
    # Says what the extra does, changes and means to decline, then asks (or applies the pre-answer).
    param([string]$Title, [string]$Does, [string]$Changes, [string]$Declining, [string]$Mode, [string]$Question)
    Write-Host ""
    Write-Host "== $Title"
    Write-Host "What it does:    $Does"
    Write-Host "What it changes: $Changes"
    Write-Host "If you decline:  $Declining"
    return (Resolve-InstallChoice -Mode (Get-Mode $Mode) -Question $Question)
}

$wantShortcut = Read-ExtraChoice -Title 'Widget shortcut' -Mode $Shortcut -Question 'Create the Ledger Widget desktop shortcut?' `
    -Does 'Puts a "Ledger Widget" shortcut on your Desktop that starts the always-on-top live-sessions widget and the backend it needs, with no console window.' `
    -Changes 'Creates "Ledger Widget.lnk" on your Desktop.' `
    -Declining 'No shortcut. You can still start the widget with widget\Start-Widget.ps1, or everything with Start-Ledger.ps1.'

$wantAutostart = $false
if ($wantShortcut) {
    $wantAutostart = Read-ExtraChoice -Title 'Start the widget at sign-in' -Mode $Autostart -Question 'Start the widget when you sign in?' `
        -Does 'Starts the widget, and the backend it needs, each time you sign in to Windows.' `
        -Changes 'Creates "Ledger Widget.lnk" in your Startup folder; it appears in Windows'' Startup apps list, where you can also switch it off.' `
        -Declining 'Nothing starts at sign-in. The desktop shortcut keeps working.'
}

$wantChime = Read-ExtraChoice -Title 'Chime hooks' -Mode $ChimeHooks -Question 'Install the Claude Code chime hooks?' `
    -Does 'Plays a short sound when a Claude Code session finishes or needs input while you are away from the keyboard. Works without the toast hooks and without the dashboard.' `
    -Changes 'Copies one script into %USERPROFILE%\.claude\hooks\chimeScripts and edits %USERPROFILE%\.claude\settings.json to add sound hooks (a Stop and a Notification entry), next to any hooks already there.' `
    -Declining 'No sounds, and your Claude Code settings are left alone.'

$wantToast = Read-ExtraChoice -Title 'Toast hooks' -Mode $ToastHooks -Question 'Install the Claude Code toast hooks?' `
    -Does 'Shows a Windows toast when a Claude Code session needs input or finishes; clicking it focuses that repo''s VS Code window. Needs the BurntToast PowerShell module.' `
    -Changes 'Copies the toast scripts into %USERPROFILE%\.claude\hooks, registers the claudecode:// protocol handler for your user, and edits %USERPROFILE%\.claude\settings.json to add Notification and Stop hooks.' `
    -Declining 'No toasts, and your Claude Code settings are left alone.'

$installedRelayPort = Get-RelayHookPort
$relayChanges = 'Copies the relay script into %USERPROFILE%\.claude\hooks\ledgerScripts and adds a PermissionRequest hook to %USERPROFILE%\.claude\settings.json with the backend port baked in.'
if ($null -eq $installedRelayPort) {
    $wantRelay = Read-ExtraChoice -Title 'Relay hook' -Mode $RelayHook -Question 'Install the Ledger relay hook?' `
        -Does 'Lets you answer a live session''s permission prompts and questions from the Ledger dashboard, on this PC or another device. The terminal dialog keeps working either way.' `
        -Changes $relayChanges `
        -Declining 'Prompts can only be answered in the terminal, and your Claude Code settings are left alone.'
} else {
    $wantRelay = Read-ExtraChoice -Title 'Relay hook (already installed)' -Mode $RelayHook -Question 'Reinstall the Ledger relay hook?' `
        -Does "The relay hook is installed for backend port $installedRelayPort. Reinstalling updates the backend port it uses to the one Ledger uses now, and refreshes its scripts." `
        -Changes "Rewrites the relay script and its PermissionRequest entry in %USERPROFILE%\.claude\settings.json (the entry is updated in place, not added again)." `
        -Declining "The hook stays on port $installedRelayPort; if the backend runs on another port, dashboard answers won't reach your sessions."
}

$lineageLinksFile = Join-Path (Get-LedgerHistoryDir -Root $extrasRoot) 'session-links.jsonl'
$wantLineage = Read-ExtraChoice -Title 'Lineage hook' -Mode $LineageHook -Question 'Install the Ledger lineage hook?' `
    -Does 'Lets the dashboard show which session started which, for example a "claude -p" run from another session. It adds one short PowerShell start (about 0.3 s) to every Claude Code session start and never blocks one.' `
    -Changes "Copies one script into %USERPROFILE%\.claude\hooks\ledgerScripts and edits %USERPROFILE%\.claude\settings.json to add a session-start hook (a SessionStart entry). The hook records links in $lineageLinksFile." `
    -Declining 'Sessions started by other sessions are listed on their own, and your Claude Code settings are left alone.'

$wantBackup = Read-ExtraChoice -Title 'History backup task' -Mode $BackupTask -Question 'Register the daily history backup task?' `
    -Does 'Runs api\backup_history.py every day at 14:00 so the session history database keeps growing even when the app is not running.' `
    -Changes "Registers a Task Scheduler task named '$TaskName' that runs as you, without elevation." `
    -Declining 'History only grows while the app runs. Stop-Ledger.ps1 -UninstallBackupTask removes the task later.'

# The shortcut starts the widget hidden, so its dependencies are installed now, where failures show.
# The backup task runs the backend's venv python.
$components = @()
if ($wantShortcut) { $components += 'api', 'widget' }
if ($wantBackup) { $components += 'api' }
$components = @($components | Select-Object -Unique)
if ($components.Count -gt 0) {
    Write-Host ""
    Write-Host "Checking dependencies ($($components -join ', '))..."
    try {
        Invoke-InstallerDependencyRepair -RepoRoot $extrasRoot -Component $components
    } catch {
        Write-Host "ERROR: $($_.Exception.Message)"
        Write-Host "Nothing was installed."
        exit 1
    }
}

$results = New-Object System.Collections.Generic.List[object]

function Install-Extra {
    # Runs one extra's install script; a failure is recorded and the others still run.
    param([string]$Name, [bool]$Wanted, [scriptblock]$Install, [string]$DoneState = 'installed')
    if (-not $Wanted) {
        $results.Add([PSCustomObject]@{ Name = $Name; State = 'skipped' })
        return
    }
    Write-Host ""
    Write-Host "Installing: $Name"
    try {
        & $Install | Out-Host
        $results.Add([PSCustomObject]@{ Name = $Name; State = $DoneState })
    } catch {
        Write-Host "ERROR: $Name failed: $($_.Exception.Message)"
        $results.Add([PSCustomObject]@{ Name = $Name; State = 'failed' })
    }
}

$relayArgs = @{}
if ($BackendPort) {
    $relayArgs['BackendPort'] = $BackendPort
} elseif ((Get-LedgerRole -Root $extrasRoot) -eq 'stable') {
    # The hook belongs to the stable copy, so it gets stable's port even when this ran from a checkout.
    $relayArgs['BackendPort'] = Resolve-BackendPort -RepoRoot $extrasRoot
}

$shortcutArgs = @{}
if ($DesktopPath) { $shortcutArgs['DesktopPath'] = $DesktopPath }
if ($StartupPath) { $shortcutArgs['StartupPath'] = $StartupPath }

Install-Extra -Name 'widget shortcut' -Wanted $wantShortcut -Install {
    & (Join-Path $extrasRoot 'widget\Install-WidgetShortcut.ps1') -Desktop @shortcutArgs
}
Install-Extra -Name 'sign-in autostart' -Wanted $wantAutostart -Install {
    & (Join-Path $extrasRoot 'widget\Install-WidgetShortcut.ps1') -Startup @shortcutArgs
}
Install-Extra -Name 'chime hooks' -Wanted $wantChime -Install {
    & (Join-Path $extrasRoot 'hooks\Install-ClaudeHooks.ps1') -IncludeChimes -SkipToastHooks
}
Install-Extra -Name 'toast hooks' -Wanted $wantToast -Install {
    & (Join-Path $extrasRoot 'hooks\Install-ClaudeHooks.ps1')
}
$relayDoneState = if ($null -eq $installedRelayPort) { 'installed' } else { 'reinstalled' }
Install-Extra -Name 'relay hook' -Wanted $wantRelay -DoneState $relayDoneState -Install {
    & (Join-Path $extrasRoot 'hooks\Install-ClaudeHooks.ps1') -IncludeSessionControl -SkipToastHooks @relayArgs
}
Install-Extra -Name 'lineage hook' -Wanted $wantLineage -Install {
    & (Join-Path $extrasRoot 'hooks\Install-ClaudeHooks.ps1') -IncludeLineage -SkipToastHooks -LinksFile $lineageLinksFile
}
Install-Extra -Name 'history backup task' -Wanted $wantBackup -Install {
    & (Join-Path $extrasRoot 'hooks\ledgerScripts\Install-HistoryBackupTask.ps1') -TaskName $TaskName
}

Write-Host ""
Write-Host "Summary"
foreach ($result in $results) { Write-Host ('  {0,-20} {1}' -f $result.Name, $result.State) }
if ((@($results | Where-Object State -eq 'failed').Count -gt 0) -or $script:StartFailed) { exit 1 }
if ($installing -or $runsFromStableHome) {
    Write-Host "Done. The stable copy runs from $script:CurrentLink; start it with $script:CurrentLink\Start-Ledger.ps1."
} else {
    Write-Host "Done. Start the app with .\Start-Ledger.ps1."
}
