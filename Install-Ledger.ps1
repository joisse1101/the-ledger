<#
.SYNOPSIS
Installs the Ledger's stable copy from a release package, and sets up its optional extras on this
machine from one checklist.

.DESCRIPTION
Run once after cloning (and again whenever you want to change what is installed). It shows one
checklist of the optional extras: the desktop widget shortcut, starting the widget at sign-in, the
chime hooks, the toast hooks, the relay hook, the lineage hook, the /handover command and the daily history
backup task.
Each row says whether it is installed, and the highlighted row says what the extra does, what it
changes on the machine and what leaving it out means. Installed extras start ticked. Up/Down move,
Space ticks, Enter applies, Esc cancels with nothing changed.

Applying installs what you ticked that is missing, reinstalls what you left ticked that is installed
(so its scripts, links and port are current) and removes what you unticked that is installed, then
prints one line per extra: installed, reinstalled, removed, unchanged, skipped or failed. Removals are
confirmed once, with one question that lists all of them; if you say no, nothing is removed and the
installs still run. The app itself is never removed.

Installing a release: -Release <zip|folder> installs that release package as the stable copy; running
this script from an extracted package does the same with no argument. The stable home is
LEDGER_STABLE_HOME, or %LOCALAPPDATA%\Ledger. The steps are: check the package's ledger-release.json
(version present and usable as a folder name), stop the running stable copy, put the package in
<stable home>\app\<version>, install its backend environment and widget packages there, then point
the app\current junction at it, keep the previous version (app\previous.txt names it), delete older
ones, offer the data import, start the stable copy and continue with the extras below. When anything
before the switch fails, the new folder is deleted, the old version is still current, it is
restarted and the exit code is 1. Installing the version that is already current rebuilds it in place, unless you choose to change the
extras only: with a console and neither -Yes nor -ExtrasOnly you are asked, and extras only is the
default; -ExtrasOnly answers it without asking, and -Yes or no console keeps the rebuild. Extras only
does not stop or start the app and does not touch app\, data\ or previous.txt. -ExtrasOnly is ignored
(with a line saying so) when the package version differs from the installed one or none is installed.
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

It first checks that Python and Node are installed and stops with the download pages if not. Nothing
about the extras changes until you apply the checklist, so you can stop (Ctrl+C) or press Esc before
anything changes. Installing or reinstalling the shortcut or the sign-in entry also installs the
widget's packages (and the backend's environment) first, so the shortcut's first launch, which shows
no window while it prepares, is not slow or silently broken.

The relay hook has the backend port baked in. The checklist shows the port it was installed for and
reads "needs update" when the app uses another one; such a hook starts ticked, so applying reinstalls
it for the port in use. After the reinstall the port is read back from the Claude Code settings file,
and a different port is reported as failed. With -RelayHook no, an out-of-date hook is left as it is
and a warning says dashboard answers will not reach your sessions until it is reinstalled.

Each extra is installed by its own script (widget\Install-WidgetShortcut.ps1,
hooks\Install-ClaudeHooks.ps1 (chimes, toasts, relay, lineage and the /handover command each get their own call),
hooks\ledgerScripts\Install-HistoryBackupTask.ps1) and removed by its own (widget\Uninstall-WidgetShortcut.ps1,
hooks\Uninstall-ClaudeHooks.ps1, hooks\ledgerScripts\Uninstall-HistoryBackupTask.ps1); none asks anything
itself. Running this again is safe: shortcuts, hook entries and the scheduled task are updated in
place, never duplicated.

The per-extra switches answer a row without the checklist. The checklist appears only when at least
one extra is left at 'ask' and a console is available; when every extra is answered, the run is
unattended. With no console, an extra left at 'ask' is left as it is, and -Yes answers yes to each
of them. -Yes never removes anything.

.PARAMETER Release
A release package to install as the stable copy: a zip, or an extracted folder, that has
ledger-release.json at its root (see scripts\build_release.py).

.PARAMETER Rollback
Switch the stable copy back to the kept previous version.

.PARAMETER ExtrasOnly
When the package is the version already installed, change the extras only and leave the app as it is,
without asking. Ignored for a different version or when nothing is installed.

.PARAMETER ImportDataFrom
A checkout whose api\.ledger and api\.history are copied into the stable copy's empty data folder.

.PARAMETER StubsFile
Test only. A script dot-sourced after the helpers, so a test can replace Invoke-StableStop,
Invoke-StableStart, Invoke-InstallerDependencyRepair, Get-CheckoutBackendPorts, Read-ImportSource,
Read-ExtrasOrRebuild, and for the checklist Test-InteractiveConsole, Read-ExtraSelection, Read-YesNo, Get-RelayHookPort and
Test-LedgerBackend.

.PARAMETER Shortcut
'ask' (default), 'yes', 'no' or 'remove': the desktop shortcut that starts the widget and the backend
it needs. Yes installs or reinstalls it, no leaves it as it is, remove deletes it without asking,
ask puts it on the checklist. The other switches below take the same values.

.PARAMETER Autostart
Also start the widget at sign-in. Its own row: it can be installed without the desktop shortcut.

.PARAMETER ChimeHooks
A sound when a Claude Code session finishes or needs input while you are away. Independent of the
toast hooks.

.PARAMETER ToastHooks
The Windows toast notifications for Claude Code. Removing them also removes the claudecode:// handler.

.PARAMETER RelayHook
Answer a session's blocking prompts from the dashboard.

.PARAMETER LineageHook
The session-start hook that lets the dashboard show which session started which. It records its links
in the history folder of the copy the extras target, so the stable copy's when one is installed.

.PARAMETER HandoverCommand
The /handover command: one skill file in your Claude Code skills folder, which makes an open session write
its own handover and save it to Follow-ups. It needs the Ledger's MCP server connected to Claude Code. A
handover skill of your own is left as it is, and the installer says so.

.PARAMETER BackupTask
The daily history backup scheduled task.

.PARAMETER Yes
Answer yes to every extra left at 'ask', so the checklist is skipped. Never removes anything.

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
Show the checklist: tick what you want, untick what you want removed, press Enter.

.EXAMPLE
.\Install-Ledger.ps1 -Shortcut yes -Autostart no -ChimeHooks no -ToastHooks no -RelayHook no -LineageHook no -HandoverCommand no -BackupTask yes
Unattended: the shortcut and the backup task only.

.EXAMPLE
.\Install-Ledger.ps1 -RelayHook remove -Yes
Remove the relay hook without asking, and install or reinstall every other extra.

.EXAMPLE
.\Install-Ledger.ps1 -Release .\ledger-1.0.0.zip -ExtrasOnly
When 1.0.0 is already installed, change the extras only: the app is not stopped, rebuilt or started.

.LINK
.\Start-Ledger.ps1 starts the app; .\Stop-Ledger.ps1 stops it.
#>

param(
    [ValidateSet('ask', 'yes', 'no', 'remove')][string]$Shortcut = 'ask',
    [ValidateSet('ask', 'yes', 'no', 'remove')][string]$Autostart = 'ask',
    [ValidateSet('ask', 'yes', 'no', 'remove')][string]$ChimeHooks = 'ask',
    [ValidateSet('ask', 'yes', 'no', 'remove')][string]$ToastHooks = 'ask',
    [ValidateSet('ask', 'yes', 'no', 'remove')][string]$RelayHook = 'ask',
    [ValidateSet('ask', 'yes', 'no', 'remove')][string]$LineageHook = 'ask',
    [ValidateSet('ask', 'yes', 'no', 'remove')][string]$HandoverCommand = 'ask',
    [ValidateSet('ask', 'yes', 'no', 'remove')][string]$BackupTask = 'ask',
    [switch]$Yes,
    [string]$Release,
    [switch]$Rollback,
    [switch]$ExtrasOnly,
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

function Read-ExtrasOrRebuild {
    # Asked when the package is the version already installed; $true means change the extras only.
    param([string]$Version)
    $answer = Read-Host "Version $Version is already installed. Change the extras only (default), or rebuild the app? [E/r]"
    return ($answer.Trim() -notmatch '^(r|rebuild)$')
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

function Resolve-ExtrasOnly {
    # True when this run should change the extras only and leave the app alone: the package is the
    # version already current and either -ExtrasOnly or the console answer says so. With -Yes or no
    # console the rebuild stays, because a script that passed a package before expects that install.
    param([string]$Source)
    $current = Get-CurrentVersion
    if (-not $current) {
        if ($ExtrasOnly) { Write-Host '-ExtrasOnly ignored: there is no stable copy installed, so the package is installed.' }
        return $false
    }
    try {
        $version = [string](Read-PackageManifest -Source $Source).version
    } catch {
        return $false  # Install-ReleasePackage reports a bad package and changes nothing.
    }
    if ($version -ne $current) {
        if ($ExtrasOnly) { Write-Host "-ExtrasOnly ignored: the package is version $version but $current is installed, so the package is installed." }
        return $false
    }
    if ($ExtrasOnly) { return $true }
    if ($Yes -or -not (Test-InteractiveConsole)) { return $false }
    return (Read-ExtrasOrRebuild -Version $version)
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

# Not named extrasOnly: PowerShell variable names ignore case, so that would overwrite the -ExtrasOnly switch.
$keepApp = $false
if ($installing) {
    $source = if ($Release) { $Release } else { $PSScriptRoot }
    $keepApp = Resolve-ExtrasOnly -Source $source
    if ($keepApp) {
        Write-Host "Version $(Get-CurrentVersion) is already installed, so only the extras will be changed; the app is left as it is."
    } else {
        Install-ReleasePackage -Source $source
    }
}

# The extras run from app\current, so their shortcuts, task and hook point through the junction.
$usesStableCopy = $installing -or $runsFromStableHome
$extrasRoot = if ($usesStableCopy) { $script:CurrentLink } else { $PSScriptRoot }

# --- The extras: answers, checklist, plan, run -------------------------------------------------

# Short names for the summary and the progress lines, in checklist order.
$script:ExtraNames = [ordered]@{
    shortcut  = 'widget shortcut'
    autostart = 'sign-in autostart'
    chime     = 'chime hooks'
    toast     = 'toast hooks'
    relay     = 'relay hook'
    lineage   = 'lineage hook'
    handover  = '/handover command'
    backup    = 'history backup task'
}

function Get-SwitchAnswers {
    # Each extra's switch, with -Yes turning every 'ask' into 'yes' (it never touches 'remove').
    $answers = [ordered]@{
        shortcut  = $Shortcut
        autostart = $Autostart
        chime     = $ChimeHooks
        toast     = $ToastHooks
        relay     = $RelayHook
        lineage   = $LineageHook
        handover  = $HandoverCommand
        backup    = $BackupTask
    }
    if ($Yes) {
        foreach ($key in @($answers.Keys)) {
            if ($answers[$key] -eq 'ask') { $answers[$key] = 'yes' }
        }
    }
    return $answers
}

function Get-ChecklistStart {
    # The keys the checklist starts ticked. A row a switch answered shows that answer (yes ticked,
    # remove unticked); every other row shows what is on the machine now.
    param($State, $Answers)
    $ticked = @()
    foreach ($row in $State) {
        $answer = $Answers[$row.Key]
        if ($answer -eq 'yes' -or ($answer -ne 'remove' -and $row.Installed)) { $ticked += $row.Key }
    }
    return $ticked
}

function Resolve-AskedExtras {
    # Settles every extra still at 'ask' into 'yes', 'remove' or 'no' (leave it). With a console the
    # checklist decides; Escape, or no console, leaves them all as they are. A row a switch answered
    # keeps the switch's answer whatever the checklist shows for it.
    param($Answers, [string[]]$Asked, $State, [int]$AppPort)
    # An ordered dictionary has no Clone in Windows PowerShell 5.1, so copy it key by key.
    $settled = [ordered]@{}
    foreach ($key in $Answers.Keys) { $settled[$key] = $Answers[$key] }
    if (-not (Test-InteractiveConsole)) {
        $names = ($Asked | ForEach-Object { $script:ExtraNames[$_] }) -join ', '
        Write-Host "No console to ask on, so leaving these extras as they are: $names (pass each extra's switch, or -Yes, to install it)"
        foreach ($key in $Asked) { $settled[$key] = 'no' }
        return $settled
    }
    $start = Get-ChecklistStart -State $State -Answers $Answers
    $selection = Read-ExtraSelection -State $State -AppPort $AppPort -Ticked $start
    if ($selection.Cancelled) {
        Write-Host 'Cancelled: nothing was installed or removed from the checklist.'
        foreach ($key in $Asked) { $settled[$key] = 'no' }
        return $settled
    }
    foreach ($key in $Asked) {
        $settled[$key] = if ($selection.Ticked -contains $key) { 'yes' } elseif (($State | Where-Object Key -eq $key).Installed) { 'remove' } else { 'no' }
    }
    return $settled
}

function Get-AnswerPlan {
    # The plan for the answers: 'yes' installs or reinstalls, 'remove' removes what is installed, 'no'
    # is left out so it stays as it is. Get-ExtraPlan wants rows, so only the answered ones go in.
    param($State, $Answers)
    $answered = @($State | Where-Object { $Answers[$_.Key] -in @('yes', 'remove') })
    if ($answered.Count -eq 0) { return [PSCustomObject]@{ Install = @(); Reinstall = @(); Remove = @() } }
    $ticked = @($answered | Where-Object { $Answers[$_.Key] -eq 'yes' } | ForEach-Object { $_.Key })
    return (Get-ExtraPlan -State $answered -Ticked $ticked)
}

function Confirm-ChecklistRemovals {
    # One question listing every removal the checklist asked for; a console is there, the checklist ran.
    param([string[]]$Keys)
    Write-Host ''
    Write-Host 'You unticked installed extras, so these will be removed:'
    foreach ($key in $Keys) { Write-Host "  - $($script:ExtraNames[$key])" }
    if ($Keys -contains 'toast') { Write-Host '    (removing the toast hooks also removes the claudecode:// protocol handler)' }
    return (Read-YesNo -Question 'Remove them?')
}

function Write-StaleRelayWarning {
    # The relay hook stays as it is, but its port is not the app's: dashboard answers would never arrive.
    param($State, [int]$AppPort)
    $relay = $State | Where-Object Key -eq 'relay'
    if ($relay.Installed -and $null -ne $relay.Port -and $relay.Port -ne $AppPort) {
        Write-Host "WARNING: the relay hook is installed for port $($relay.Port) but the app uses $AppPort, so dashboard answers won't reach your sessions until it is reinstalled."
    }
}

# What installing and removing each extra runs, from the copy the extras target. The install scripts
# ask nothing; neither do the uninstall scripts, so the confirmation is the installer's.
$shortcutArgs = @{}
if ($DesktopPath) { $shortcutArgs['DesktopPath'] = $DesktopPath }
if ($StartupPath) { $shortcutArgs['StartupPath'] = $StartupPath }
$desktopArgs = @{}
if ($DesktopPath) { $desktopArgs['DesktopPath'] = $DesktopPath }
$startupArgs = @{}
if ($StartupPath) { $startupArgs['StartupPath'] = $StartupPath }
$lineageLinksFile = Join-Path (Get-LedgerHistoryDir -Root $extrasRoot) 'session-links.jsonl'

function Install-Relay {
    # Installs the relay hook for the app's port, then reads the port back: a hook that does not
    # carry the requested port would silently miss the dashboard, so that is a failure.
    & (Join-Path $extrasRoot 'hooks\Install-ClaudeHooks.ps1') -IncludeSessionControl -SkipToastHooks -BackendPort $appPort | Out-Host
    $written = Get-RelayHookPort
    if ($written -ne $appPort) {
        $shown = if ($null -eq $written) { 'none' } else { $written }
        throw "the relay hook was installed for port $appPort but settings.json holds port $shown."
    }
    if (-not (Test-LedgerBackend -Port $appPort)) {
        Write-Host "WARNING: no Ledger backend answers on port $appPort yet; the hook works once the app runs there."
    }
}

$script:ExtraActions = @{
    shortcut  = @{
        Install = { & (Join-Path $extrasRoot 'widget\Install-WidgetShortcut.ps1') -Desktop @shortcutArgs }
        Remove  = { & (Join-Path $extrasRoot 'widget\Uninstall-WidgetShortcut.ps1') -Desktop @desktopArgs }
    }
    autostart = @{
        Install = { & (Join-Path $extrasRoot 'widget\Install-WidgetShortcut.ps1') -Startup @shortcutArgs }
        Remove  = { & (Join-Path $extrasRoot 'widget\Uninstall-WidgetShortcut.ps1') -Startup @startupArgs }
    }
    chime     = @{
        Install = { & (Join-Path $extrasRoot 'hooks\Install-ClaudeHooks.ps1') -IncludeChimes -SkipToastHooks }
        Remove  = { & (Join-Path $extrasRoot 'hooks\Uninstall-ClaudeHooks.ps1') -IncludeChimes -SkipToastHooks }
    }
    toast     = @{
        Install = { & (Join-Path $extrasRoot 'hooks\Install-ClaudeHooks.ps1') }
        Remove  = { & (Join-Path $extrasRoot 'hooks\Uninstall-ClaudeHooks.ps1') }
    }
    relay     = @{
        Install = { Install-Relay }
        Remove  = { & (Join-Path $extrasRoot 'hooks\Uninstall-ClaudeHooks.ps1') -IncludeSessionControl -SkipToastHooks }
    }
    lineage   = @{
        Install = { & (Join-Path $extrasRoot 'hooks\Install-ClaudeHooks.ps1') -IncludeLineage -SkipToastHooks -LinksFile $lineageLinksFile }
        Remove  = { & (Join-Path $extrasRoot 'hooks\Uninstall-ClaudeHooks.ps1') -IncludeLineage -SkipToastHooks }
    }
    handover  = @{
        Blocked = { Get-HandoverSkillBlock }
        Install = { & (Join-Path $extrasRoot 'hooks\Install-ClaudeHooks.ps1') -IncludeHandoverCommand -SkipToastHooks }
        Remove  = { & (Join-Path $extrasRoot 'hooks\Uninstall-ClaudeHooks.ps1') -IncludeHandoverCommand -SkipToastHooks }
    }
    backup    = @{
        Install = { & (Join-Path $extrasRoot 'hooks\ledgerScripts\Install-HistoryBackupTask.ps1') -TaskName $TaskName }
        Remove  = { & (Join-Path $extrasRoot 'hooks\ledgerScripts\Uninstall-HistoryBackupTask.ps1') -TaskName $TaskName }
    }
}

function Invoke-ExtraStep {
    # Runs one extra's install, reinstall or removal and returns its final state word. A failure is
    # reported and returned as 'failed', so the other extras still run. An extra with a Blocked check
    # that names a reason is not installed: it says why and returns 'skipped'.
    param([string]$Key, [ValidateSet('install', 'reinstall', 'remove')][string]$Action)
    $name = $script:ExtraNames[$Key]
    if ($Action -ne 'remove' -and $script:ExtraActions[$Key].ContainsKey('Blocked')) {
        $reason = & $script:ExtraActions[$Key].Blocked
        if ($reason) {
            Write-Host ''
            Write-Host "Not installing ${name}: $reason"
            return 'skipped'
        }
    }
    $progress = @{ install = 'Installing'; reinstall = 'Reinstalling'; remove = 'Removing' }[$Action]
    $done = @{ install = 'installed'; reinstall = 'reinstalled'; remove = 'removed' }[$Action]
    Write-Host ''
    Write-Host "${progress}: $name"
    $step = if ($Action -eq 'remove') { $script:ExtraActions[$Key].Remove } else { $script:ExtraActions[$Key].Install }
    try {
        & $step | Out-Host
        return $done
    } catch {
        Write-Host "ERROR: $name failed: $($_.Exception.Message)"
        return 'failed'
    }
}

function Get-DependencyComponents {
    # The shortcut and the sign-in entry start the widget hidden, so its packages (and the backend's
    # environment) are installed now, where failures show. The backup task runs the backend's venv python.
    param($Plan)
    $changed = @($Plan.Install) + @($Plan.Reinstall)
    $components = @()
    if (($changed -contains 'shortcut') -or ($changed -contains 'autostart')) { $components += 'api', 'widget' }
    if ($changed -contains 'backup') { $components += 'api' }
    return @($components | Select-Object -Unique)
}

# The port the app uses now: resolved here, after the stable copy has started, so it matches the
# backend that is really running.
$appPort = if ($BackendPort) { $BackendPort } else { Resolve-BackendPort -RepoRoot $extrasRoot }

$stateArgs = @{ TaskName = $TaskName }
if ($DesktopPath) { $stateArgs['DesktopPath'] = $DesktopPath }
if ($StartupPath) { $stateArgs['StartupPath'] = $StartupPath }
$state = @(Get-ExtraState @stateArgs)

$answers = Get-SwitchAnswers
$asked = @($answers.Keys | Where-Object { $answers[$_] -eq 'ask' })
if ($asked.Count -gt 0) {
    $answers = Resolve-AskedExtras -Answers $answers -Asked $asked -State $state -AppPort $appPort
}

$plan = Get-AnswerPlan -State $state -Answers $answers
$checklistRemovals = @($plan.Remove | Where-Object { $_ -in $asked })
if ($checklistRemovals.Count -gt 0 -and -not (Confirm-ChecklistRemovals -Keys $checklistRemovals)) {
    Write-Host 'Nothing was removed.'
    $plan.Remove = @($plan.Remove | Where-Object { $_ -notin $checklistRemovals })
}
if ($answers['relay'] -eq 'no') { Write-StaleRelayWarning -State $state -AppPort $appPort }

Write-Host ''
Write-Host (Get-ExtraSummaryLine -Plan $plan -Total $state.Count)

$components = Get-DependencyComponents -Plan $plan
if ($components.Count -gt 0) {
    Write-Host ''
    Write-Host "Checking dependencies ($($components -join ', '))..."
    try {
        Invoke-InstallerDependencyRepair -RepoRoot $extrasRoot -Component $components
    } catch {
        Write-Host "ERROR: $($_.Exception.Message)"
        Write-Host 'Nothing was installed.'
        exit 1
    }
}

# Every extra gets a summary line: what was done, or why nothing was.
$results = @(foreach ($row in $state) {
    $action = if ($row.Key -in $plan.Install) { 'install' } elseif ($row.Key -in $plan.Reinstall) { 'reinstall' } elseif ($row.Key -in $plan.Remove) { 'remove' } else { $null }
    $outcome = if ($action) { Invoke-ExtraStep -Key $row.Key -Action $action } elseif ($row.Installed) { 'unchanged' } else { 'skipped' }
    [PSCustomObject]@{ Name = $script:ExtraNames[$row.Key]; State = $outcome }
})

Write-Host ''
Write-Host 'Summary'
foreach ($result in $results) { Write-Host ('  {0,-20} {1}' -f $result.Name, $result.State) }
if ((@($results | Where-Object State -eq 'failed').Count -gt 0) -or $script:StartFailed) { exit 1 }
if ($usesStableCopy) {
    Write-Host "Done. The stable copy runs from $script:CurrentLink; start it with $script:CurrentLink\Start-Ledger.ps1."
} else {
    Write-Host "Done. Start the app with .\Start-Ledger.ps1."
}
