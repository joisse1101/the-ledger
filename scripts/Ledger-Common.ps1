<#
.SYNOPSIS
Shared helpers for the Ledger start and install scripts. Dot-source it; it runs nothing on its own.

.DESCRIPTION
One copy of the logic Start-Ledger.ps1, Install-Ledger.ps1, widget\Start-Widget.ps1 and
hooks\Install-ClaudeHooks.ps1 all need: the repo root's .env parser, port resolution, the
prerequisite check and the stamp comparison the dependency repair is built on. Every function takes
its inputs as parameters (paths, hashtables, a command resolver) so the tests can drive it without
touching real user state.

    . (Join-Path $PSScriptRoot 'scripts\Ledger-Common.ps1')
#>

# Official download pages printed when a prerequisite is missing.
$script:LedgerPrerequisites = @(
    [PSCustomObject]@{ Name = 'Python'; Command = 'python'; Url = 'https://www.python.org/downloads/'; RemoteOnly = $false }
    [PSCustomObject]@{ Name = 'Node';   Command = 'node';   Url = 'https://nodejs.org/en/download';   RemoteOnly = $false }
    [PSCustomObject]@{ Name = 'Docker'; Command = 'docker'; Url = 'https://www.docker.com/products/docker-desktop/'; RemoteOnly = $true }
)

function Read-EnvFile {
    # KEY=value lines of a .env file as a hashtable; comments, blanks and a missing file give nothing.
    param([string]$Path)
    $values = @{}
    if (-not (Test-Path $Path)) { return $values }
    foreach ($line in Get-Content $Path) {
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$' -and $line -notmatch '^\s*#') {
            $values[$Matches[1]] = $Matches[2]
        }
    }
    return $values
}

function Resolve-Port {
    # Highest wins: explicit parameter, the repo .env, an already-set environment variable, the default.
    param(
        [int]$Explicit,
        [string]$Name,
        [int]$Default,
        [hashtable]$EnvFileValues = @{}
    )
    if ($Explicit) { return $Explicit }
    if ($EnvFileValues.ContainsKey($Name)) { return [int]$EnvFileValues[$Name] }
    $existing = [Environment]::GetEnvironmentVariable($Name)
    if ($existing) { return [int]$existing }
    return $Default
}

function Get-MissingPrerequisites {
    # The prerequisites that cannot be found. Docker counts only with -Remote. -Resolver maps a
    # command name to $true/$false so a test can pretend a tool is absent.
    param(
        [switch]$Remote,
        [scriptblock]$Resolver = { param($command) [bool](Get-Command $command -ErrorAction SilentlyContinue) }
    )
    $script:LedgerPrerequisites |
        Where-Object { ($Remote -or -not $_.RemoteOnly) -and -not (& $Resolver $_.Command) }
}

function Test-Prerequisites {
    # Prints each missing prerequisite with where to install it and returns $false if any is missing,
    # so the caller can stop before touching anything. See Get-MissingPrerequisites for the switches.
    param(
        [switch]$Remote,
        [scriptblock]$Resolver = { param($command) [bool](Get-Command $command -ErrorAction SilentlyContinue) }
    )
    $missing = @(Get-MissingPrerequisites -Remote:$Remote -Resolver $Resolver)
    foreach ($tool in $missing) {
        Write-Host "$($tool.Name) is not installed. Download it from $($tool.Url)"
    }
    return ($missing.Count -eq 0)
}

function Get-FilesStamp {
    # One hash over the content of the given files, in the order given; a missing file is an error
    # for the caller to see rather than a silently shorter stamp.
    param([string[]]$Path)
    $hashes = foreach ($file in $Path) { (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash }
    $bytes = [Text.Encoding]::UTF8.GetBytes(($hashes -join ':'))
    return ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($bytes)) -replace '-', '')
}

function Test-Stamp {
    # True when the stamp file exists and records exactly this value.
    param([string]$StampPath, [string]$Value)
    if (-not (Test-Path $StampPath)) { return $false }
    return ((Get-Content $StampPath -Raw).Trim() -eq $Value)
}

function Write-Stamp {
    param([string]$StampPath, [string]$Value)
    Set-Content -Path $StampPath -Value $Value -Encoding ascii
}

# The folder that holds api/, web/ and (in a stable copy) the release manifest. Functions take -Root
# so tests can point elsewhere.
$script:LedgerRepoRoot = Split-Path $PSScriptRoot -Parent
$script:LedgerManifestName = 'ledger-release.json'
$script:LedgerStableHomeVariable = 'LEDGER_STABLE_HOME'

# Port ranges: the stable copy's slice, the dev slice used while stable is installed, and the whole
# span when there is no stable copy.
$script:LedgerStablePortRange = 8501..8509
$script:LedgerDevPortRange = 8510..8599
$script:LedgerFullPortRange = 8501..8599

function Get-LedgerRole {
    # 'stable' when ledger-release.json sits at the copy's root, else 'dev' (same rule as app/core/instance.py).
    param([string]$Root = $script:LedgerRepoRoot)
    if (Test-Path -LiteralPath (Join-Path $Root $script:LedgerManifestName) -PathType Leaf) { return 'stable' }
    return 'dev'
}

function Get-LedgerStableHome {
    # LEDGER_STABLE_HOME, else the Ledger folder in LOCALAPPDATA.
    $configured = [Environment]::GetEnvironmentVariable($script:LedgerStableHomeVariable)
    if ($configured) { return $configured }
    return (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Ledger')
}

function Test-LedgerStableInstalled {
    # True when <stable home>\app\current holds a release manifest.
    $manifest = Join-Path (Get-LedgerStableHome) "app\current\$($script:LedgerManifestName)"
    return (Test-Path -LiteralPath $manifest -PathType Leaf)
}

function Get-LedgerConfigRoot {
    # The folder that holds .env, .ledger-ports.json and .ledger-run.json: the stable home for the
    # stable copy (so they survive upgrades), the repo root for a dev copy.
    param([string]$Root = $script:LedgerRepoRoot)
    if ((Get-LedgerRole -Root $Root) -eq 'stable') { return (Get-LedgerStableHome) }
    return $Root
}

function Get-LedgerPortsFile {
    # Chosen ports survive between runs here (gitignored in a checkout).
    param([string]$Root = $script:LedgerRepoRoot)
    Join-Path (Get-LedgerConfigRoot -Root $Root) '.ledger-ports.json'
}

function Get-LedgerRunFile {
    # The PIDs of what the last start launched; deleted on stop.
    param([string]$Root = $script:LedgerRepoRoot)
    Join-Path (Get-LedgerConfigRoot -Root $Root) '.ledger-run.json'
}

function Get-LedgerEnvFile {
    param([string]$Root = $script:LedgerRepoRoot)
    Join-Path (Get-LedgerConfigRoot -Root $Root) '.env'
}

function Get-LedgerPortRange {
    # The ports this copy picks from when nothing is configured or saved.
    param([string]$Root = $script:LedgerRepoRoot)
    if ((Get-LedgerRole -Root $Root) -eq 'stable') { return $script:LedgerStablePortRange }
    if (Test-LedgerStableInstalled) { return $script:LedgerDevPortRange }
    return $script:LedgerFullPortRange
}

function Get-SavedPorts {
    # The saved choice as a hashtable of name -> port; a missing file is no choice yet, an
    # unreadable one is an error for the caller to see.
    param([string]$Path = (Get-LedgerPortsFile))
    $saved = @{}
    if (-not (Test-Path $Path)) { return $saved }
    $parsed = Get-Content $Path -Raw | ConvertFrom-Json
    foreach ($property in $parsed.PSObject.Properties) { $saved[$property.Name] = [int]$property.Value }
    return $saved
}

function Save-Port {
    param([string]$Name, [int]$Port, [string]$Path = (Get-LedgerPortsFile))
    $saved = Get-SavedPorts -Path $Path
    $saved[$Name] = $Port
    $folder = Split-Path $Path -Parent
    if (-not (Test-Path -LiteralPath $folder)) { New-Item -ItemType Directory -Path $folder | Out-Null }
    $saved | ConvertTo-Json | Set-Content -Path $Path -Encoding utf8
}

function Test-PortFree {
    # Free means bindable on loopback (where the backend listens) and on every interface (where the
    # gateway publishes); Windows lets the second succeed while another process holds the first.
    param([int]$Port)
    foreach ($address in @([Net.IPAddress]::Loopback, [Net.IPAddress]::Any)) {
        $listener = New-Object Net.Sockets.TcpListener($address, $Port)
        try {
            $listener.Start()
        } catch [Net.Sockets.SocketException] {
            return $false
        } finally {
            $listener.Stop()
        }
    }
    return $true
}

function Test-LedgerBackend {
    # True when something on the port answers /api/meta the way this app's backend does.
    param([int]$Port)
    try {
        $meta = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/meta" -TimeoutSec 3
    } catch {
        return $false
    }
    return [bool]($meta.PSObject.Properties['remote_mode'] -and $meta.PSObject.Properties['refreshed_at'])
}

function Resolve-LedgerPort {
    # Explicit parameter, then .env, then the saved port, then the first free port in the range.
    # A saved port outside -Range is ignored (a checkout saved 8501 before stable took 8501-8509).
    # Returns the port and where it came from; Source 'scanned' means the caller should save it.
    # A saved port that is busy stays when -ReuseWhen says what holds it is ours (the backend).
    # -Exclude keeps services of one start from being handed the same scanned port.
    param(
        [int]$Explicit,
        [string]$Name,
        [hashtable]$EnvFileValues = @{},
        [hashtable]$SavedPorts = @{},
        [int[]]$Exclude = @(),
        [int[]]$Range = (Get-LedgerPortRange),
        [scriptblock]$IsFree = { param($port) Test-PortFree -Port $port },
        [scriptblock]$ReuseWhen = { param($port) $false }
    )
    if ($Explicit) { return [PSCustomObject]@{ Port = $Explicit; Source = 'parameter' } }
    if ($EnvFileValues.ContainsKey($Name)) { return [PSCustomObject]@{ Port = [int]$EnvFileValues[$Name]; Source = 'env' } }

    if ($SavedPorts.ContainsKey($Name)) {
        $saved = [int]$SavedPorts[$Name]
        if (($saved -in $Range) -and ($saved -notin $Exclude) -and ((& $IsFree $saved) -or (& $ReuseWhen $saved))) {
            return [PSCustomObject]@{ Port = $saved; Source = 'saved' }
        }
    }

    foreach ($candidate in $Range) {
        if (($candidate -notin $Exclude) -and (& $IsFree $candidate)) {
            return [PSCustomObject]@{ Port = $candidate; Source = 'scanned' }
        }
    }
    throw "No free port left in $($Range[0])-$($Range[-1]) for $Name."
}

# Stamps live inside the folder they describe, so deleting the folder resets the stamp.
$script:VenvStampName = '.requirements-stamp'
$script:NpmStampName = '.lock-stamp'

function Get-ElectronPath {
    param([string]$RepoRoot)
    Join-Path $RepoRoot 'widget\node_modules\electron\dist\electron.exe'
}

function Test-VenvCurrent {
    # The interpreter exists and the requirements are the ones last installed.
    param([string]$RepoRoot)
    $apiDir = Join-Path $RepoRoot 'api'
    $venvDir = Join-Path $apiDir '.venv'
    if (-not (Test-Path (Join-Path $venvDir 'Scripts\python.exe'))) { return $false }
    $requirements = Get-ChildItem -Path $apiDir -Filter 'requirements*.txt' | Sort-Object Name | ForEach-Object FullName
    return (Test-Stamp -StampPath (Join-Path $venvDir $script:VenvStampName) -Value (Get-FilesStamp -Path $requirements))
}

function Test-NpmCurrent {
    # node_modules holds packages (not just the stamp) and they are the lockfile's.
    param([string]$ProjectDir)
    $modulesDir = Join-Path $ProjectDir 'node_modules'
    if (-not (Test-Path $modulesDir)) { return $false }
    $packages = @(Get-ChildItem -LiteralPath $modulesDir -Force | Where-Object Name -ne $script:NpmStampName)
    if ($packages.Count -eq 0) { return $false }
    $lockStamp = Get-FilesStamp -Path (Join-Path $ProjectDir 'package-lock.json')
    return (Test-Stamp -StampPath (Join-Path $modulesDir $script:NpmStampName) -Value $lockStamp)
}

function Get-DependencyRepairs {
    # The ordered steps needed to bring the chosen components ('api', 'web', 'widget') up to date;
    # nothing when everything is current. Electron is planned whenever its binary is missing and is
    # skipped at run time if the npm step already fetched it.
    param([string]$RepoRoot, [string[]]$Component = @('api', 'web', 'widget'))
    $steps = New-Object System.Collections.Generic.List[object]
    function Add-Step([string]$Name, [string]$Action, [string]$Directory) {
        $steps.Add([PSCustomObject]@{ Component = $Name; Action = $Action; Directory = $Directory })
    }
    $apiDir = Join-Path $RepoRoot 'api'
    if (('api' -in $Component) -and -not (Test-VenvCurrent -RepoRoot $RepoRoot)) {
        if (-not (Test-Path (Join-Path $apiDir '.venv\Scripts\python.exe'))) { Add-Step 'api' 'venv' $apiDir }
        Add-Step 'api' 'pip' $apiDir
    }
    foreach ($name in @('web', 'widget')) {
        $projectDir = Join-Path $RepoRoot $name
        if (($name -in $Component) -and -not (Test-NpmCurrent -ProjectDir $projectDir)) { Add-Step $name 'npm' $projectDir }
    }
    if (('widget' -in $Component) -and -not (Test-Path (Get-ElectronPath -RepoRoot $RepoRoot))) {
        Add-Step 'widget' 'electron' (Join-Path $RepoRoot 'widget')
    }
    return $steps.ToArray()
}

function Get-DependencyStepText {
    param($Step)
    switch ($Step.Action) {
        'venv'     { return "Creating the backend's Python environment" }
        'pip'      { return "Installing the backend requirements" }
        'npm'      { return "Installing the $($Step.Component) packages (npm ci)" }
        'electron' { return "Fetching the Electron binary" }
    }
}

function Get-RequirementsFile {
    # requirements-dev.txt in a checkout; a release package ships only requirements.txt.
    param([string]$ApiDir)
    if (Test-Path -LiteralPath (Join-Path $ApiDir 'requirements-dev.txt')) { return 'requirements-dev.txt' }
    return 'requirements.txt'
}

function Invoke-DependencyStep {
    # Runs one repair step for real; $true when its command succeeded.
    param($Step)
    Push-Location $Step.Directory
    try {
        switch ($Step.Action) {
            'venv'     { & python -m venv .venv }
            'pip'      { & (Join-Path $Step.Directory '.venv\Scripts\python.exe') -m pip install -r (Get-RequirementsFile -ApiDir $Step.Directory) }
            'npm'      { & npm ci }
            'electron' { & node (Join-Path $Step.Directory 'node_modules\electron\install.js') }
        }
        return ($LASTEXITCODE -eq 0)
    } finally {
        Pop-Location
    }
}

function Invoke-DependencyRepair {
    # Applies Get-DependencyRepairs, saying what it does, recording a stamp after each successful
    # install, and throwing when a step fails so the caller starts nothing. -Installer takes a step
    # and returns success; tests pass a fake so no network or real install is involved.
    param(
        [string]$RepoRoot,
        [string[]]$Component = @('api', 'web', 'widget'),
        [scriptblock]$Installer = { param($step) Invoke-DependencyStep -Step $step }
    )
    foreach ($step in (Get-DependencyRepairs -RepoRoot $RepoRoot -Component $Component)) {
        if ($step.Action -eq 'electron' -and (Test-Path (Get-ElectronPath -RepoRoot $RepoRoot))) { continue }
        $text = Get-DependencyStepText -Step $step
        Write-Host "$text..."
        if (-not (& $Installer $step)) {
            throw "$text failed. Check your network connection and try again; nothing was started."
        }
        if ($step.Action -eq 'electron' -and -not (Test-Path (Get-ElectronPath -RepoRoot $RepoRoot))) {
            throw "The Electron binary is missing and could not be downloaded; nothing was started."
        }
        Save-DependencyStamp -Step $step
    }
}

function Save-DependencyStamp {
    param($Step)
    if ($Step.Action -eq 'pip') {
        $requirements = Get-ChildItem -Path $Step.Directory -Filter 'requirements*.txt' | Sort-Object Name | ForEach-Object FullName
        Write-Stamp -StampPath (Join-Path $Step.Directory ".venv\$script:VenvStampName") -Value (Get-FilesStamp -Path $requirements)
    } elseif ($Step.Action -eq 'npm') {
        $lockStamp = Get-FilesStamp -Path (Join-Path $Step.Directory 'package-lock.json')
        Write-Stamp -StampPath (Join-Path $Step.Directory "node_modules\$script:NpmStampName") -Value $lockStamp
    }
}

function Wait-Until {
    # Polls the condition until it is true or the timeout passes; it is always checked at least once.
    param([scriptblock]$Condition, [int]$TimeoutSeconds, [double]$IntervalSeconds = 1)
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        if (& $Condition) { return $true }
        Start-Sleep -Milliseconds ([int]($IntervalSeconds * 1000))
    } while ((Get-Date) -lt $deadline)
    return $false
}

function Send-TerminalHostShutdown {
    # Legacy: stops a terminal host left by an older version. Asks the host to end its sessions the clean way (each claude gets /exit) and exit. True when
    # the request was sent; false when the host can't be reached, so the caller falls back to a kill.
    param([int]$Port, [string]$Secret)
    $timeoutMs = 3000
    $socket = New-Object System.Net.WebSockets.ClientWebSocket
    try {
        $socket.Options.SetRequestHeader('x-ledger-host-secret', $Secret)
        $none = [System.Threading.CancellationToken]::None
        if (-not $socket.ConnectAsync([Uri]"ws://127.0.0.1:$Port/control", $none).Wait($timeoutMs)) { return $false }
        $bytes = [System.Text.Encoding]::UTF8.GetBytes('{"op":"shutdown"}')
        $segment = New-Object 'System.ArraySegment[byte]' (, $bytes)
        $text = [System.Net.WebSockets.WebSocketMessageType]::Text
        return $socket.SendAsync($segment, $text, $true, $none).Wait($timeoutMs)
    } catch {
        return $false
    } finally {
        $socket.Dispose()
    }
}

function Stop-TerminalHost {
    # Legacy: stops a terminal host left by an older version (this version has none). Stops the
    # terminal session host named in <LedgerDir>\terminal-host.json, then removes the file.
    # It first asks the host to shut down, which ends each browser-started claude session with its own
    # /exit, so they close like any other session. A host that can't be asked, or is still running
    # after the grace period, is killed with the claude processes under it. No file, a dead pid or a
    # pid that now belongs to another program (pids get reused) is not an error: nothing is stopped
    # and the file goes.
    param([string]$LedgerDir, [int]$GraceSeconds = 20)
    $file = Join-Path $LedgerDir 'terminal-host.json'
    if (-not (Test-Path -LiteralPath $file)) { return }
    $published = $null
    try {
        $published = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
    } catch {
        Write-Warning "Could not read the terminal host's pid from ${file}: $_"
    }
    $hostPid = if ($published) { [int]$published.pid } else { $null }
    $process = if ($hostPid) { Get-Process -Id $hostPid -ErrorAction SilentlyContinue } else { $null }
    if ($process -and $process.ProcessName -like 'python*') {
        Write-Host "Stopping the terminal host (PID $hostPid) and its sessions..."
        if (Send-TerminalHostShutdown -Port ([int]$published.port) -Secret ([string]$published.secret)) {
            # Wait-Process writes an error on a timeout; the check below decides what happens next.
            $process | Wait-Process -Timeout $GraceSeconds -ErrorAction SilentlyContinue
        }
        if (-not $process.HasExited) {
            & taskkill.exe /PID $hostPid /T /F | Out-Null
        }
    } else {
        Write-Host "The terminal host isn't running - nothing to stop."
    }
    Remove-Item -LiteralPath $file -Force
}

function Test-HttpUp {
    # True when the URL answers 200.
    param([string]$Url)
    try {
        return ((Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Get-RunningWidget {
    # The widget's Electron main process (the one without a --type switch) for this widget folder.
    param([string]$WidgetDir)
    @(Get-CimInstance Win32_Process -Filter "Name = 'electron.exe'" |
        Where-Object { $_.CommandLine -like "*$WidgetDir*" -and $_.CommandLine -notmatch '--type=' })
}

function Write-StartSummary {
    # One line per piece: Name, State ('running', 'already running', 'skipped' or 'failed') and an
    # optional Address. Returns $false when any piece failed.
    param([object[]]$Result)
    foreach ($item in $Result) {
        $line = '{0,-9} {1}' -f $item.Name, $item.State
        if ($item.Address) { $line += "  $($item.Address)" }
        Write-Host $line
    }
    return (@($Result | Where-Object { $_.State -eq 'failed' }).Count -eq 0)
}

function Read-YesNo {
    # Asks on the console; anything but y or yes is a no.
    param([string]$Question)
    return ((Read-Host "$Question [y/N]") -match '^(y|yes)$')
}

function Resolve-BackendPort {
    # The backend port by the shared rules (parameter, .env, saved, first free); a scanned port is saved.
    # .env and the saved ports come from the copy's config root.
    param([string]$RepoRoot, [int]$Explicit)
    $portsFile = Get-LedgerPortsFile -Root $RepoRoot
    $port = Resolve-LedgerPort -Explicit $Explicit -Name 'BACKEND_PORT' `
        -EnvFileValues (Read-EnvFile -Path (Get-LedgerEnvFile -Root $RepoRoot)) -SavedPorts (Get-SavedPorts -Path $portsFile) `
        -Range (Get-LedgerPortRange -Root $RepoRoot) -ReuseWhen { param($candidate) Test-LedgerBackend -Port $candidate }
    if ($port.Source -eq 'scanned') { Save-Port -Name 'BACKEND_PORT' -Port $port.Port -Path $portsFile }
    return $port.Port
}

function Test-InteractiveConsole {
    # True when a person can answer a prompt: a user session with input that is not redirected.
    return ([Environment]::UserInteractive -and -not [Console]::IsInputRedirected)
}

function Get-RelayHookPort {
    # The backend port baked into the installed relay hook's command, or $null when the hook (or the
    # settings file) is not there.
    param([string]$SettingsPath = (Join-Path $env:USERPROFILE '.claude\settings.json'))
    if (-not (Test-Path $SettingsPath)) { return $null }
    $settings = Get-Content $SettingsPath -Raw | ConvertFrom-Json
    if (-not $settings.PSObject.Properties['hooks'] -or -not $settings.hooks.PSObject.Properties['PermissionRequest']) { return $null }
    foreach ($entry in @($settings.hooks.PermissionRequest)) {
        foreach ($hook in @($entry.hooks)) {
            if ($hook.command -match 'Relay-PermissionRequest\.ps1.*\s-Port\s+(\d+)') { return [int]$Matches[1] }
        }
    }
    return $null
}

# The optional extras, with the script name their hook entry is found by (as the installers do).
$script:LedgerHookScripts = [ordered]@{
    chime   = 'Play-ClaudeChime.ps1'
    toast   = 'Send-ClaudeToast.ps1'
    relay   = 'Relay-PermissionRequest.ps1'
    lineage = 'Register-SessionLineage.ps1'
}
$script:LedgerShortcutName = 'Ledger Widget.lnk'

# The line that marks an installed skill as the Ledger's. A skill file without it is the user's own.
$script:LedgerSkillMarker = '<!-- ledger-skill: handover -->'

function Get-HandoverSkillPath {
    # Where the /handover skill is installed for the current user.
    return (Join-Path $env:USERPROFILE '.claude\skills\handover\SKILL.md')
}

function Test-LedgerSkillFile {
    # True when the file is there and holds the Ledger's marker on a line of its own.
    param([Parameter(Mandatory)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
    return [bool](@(Get-Content -LiteralPath $Path) | Where-Object { $_.Trim() -eq $script:LedgerSkillMarker })
}

function Get-HandoverSkillBlock {
    # Why the /handover skill must not be written, or $null when its path is free or holds the Ledger's file.
    param([string]$Path = (Get-HandoverSkillPath))
    if (-not (Test-Path -LiteralPath $Path) -or (Test-LedgerSkillFile -Path $Path)) { return $null }
    return "you already have a skill named handover that the Ledger did not install ($Path), so it is left as it is. Rename or move it to install the /handover command."
}

function Get-ExtraState {
    # One object per extra (shortcut, autostart, chime, toast, relay, lineage, handover, backup) with Key,
    # Installed and Port. Port is the backend port the relay hook was installed for ($null on every
    # other row, and on the relay row when the hook is missing or its command names no port). The
    # paths and -TaskExists take the places the real Desktop, Startup, settings.json, skill file and
    # Task Scheduler would be, so a test can point them at a sandbox; -TaskExists takes the task name
    # and returns $true or $false.
    param(
        [string]$DesktopPath = [Environment]::GetFolderPath('Desktop'),
        [string]$StartupPath = [Environment]::GetFolderPath('Startup'),
        [string]$SettingsPath = (Join-Path $env:USERPROFILE '.claude\settings.json'),
        [string]$SkillPath = (Get-HandoverSkillPath),
        [string]$TaskName = 'Ledger History Backup',
        [scriptblock]$TaskExists = { param($name) [bool](Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) }
    )
    function New-State([string]$Key, [bool]$Installed, $Port = $null) {
        [PSCustomObject]@{ Key = $Key; Installed = $Installed; Port = $Port }
    }
    function Test-HookInstalled($Settings, [string]$ScriptName) {
        if (-not $Settings -or -not $Settings.PSObject.Properties['hooks']) { return $false }
        foreach ($event in $Settings.hooks.PSObject.Properties) {
            foreach ($entry in @($event.Value)) {
                foreach ($hook in @($entry.hooks)) {
                    if ($hook.command -like "*$ScriptName*") { return $true }
                }
            }
        }
        return $false
    }
    $settings = $null
    if (Test-Path -LiteralPath $SettingsPath) { $settings = Get-Content -LiteralPath $SettingsPath -Raw | ConvertFrom-Json }

    New-State 'shortcut' (Test-Path -LiteralPath (Join-Path $DesktopPath $script:LedgerShortcutName))
    New-State 'autostart' (Test-Path -LiteralPath (Join-Path $StartupPath $script:LedgerShortcutName))
    foreach ($key in $script:LedgerHookScripts.Keys) {
        $port = $null
        if ($key -eq 'relay') { $port = Get-RelayHookPort -SettingsPath $SettingsPath }
        New-State $key (Test-HookInstalled $settings $script:LedgerHookScripts[$key]) $port
    }
    New-State 'handover' (Test-LedgerSkillFile -Path $SkillPath)
    New-State 'backup' ([bool](& $TaskExists $TaskName))
}

# What the installer tells the user about each extra, in checklist order (the order of Get-ExtraState).
# Does / Changes / Declining are shown for the highlighted row, so each one says what the user needs
# to decide: what it gives, what it touches on the machine, and what leaving it out means.
function New-ExtraInfo([string]$Key, [string]$Name, [string]$Group, [string]$Does, [string]$Changes, [string]$Declining) {
    [PSCustomObject]@{ Key = $Key; Name = $Name; Group = $Group; Does = $Does; Changes = $Changes; Declining = $Declining }
}

$script:LedgerExtraCatalog = @(
    New-ExtraInfo 'shortcut' 'Widget shortcut' 'Widget' `
        'Puts a "Ledger Widget" shortcut on your Desktop that starts the always-on-top live-sessions widget and the backend it needs, with no console window.' `
        'Creates "Ledger Widget.lnk" on your Desktop.' `
        'No shortcut. You can still start the widget with widget\Start-Widget.ps1, or everything with Start-Ledger.ps1.'
    New-ExtraInfo 'autostart' 'Start the widget at sign-in' 'Widget' `
        'Starts the widget, and the backend it needs, each time you sign in to Windows.' `
        'Creates "Ledger Widget.lnk" in your Startup folder; it appears in Windows'' Startup apps list, where you can also switch it off.' `
        'Nothing starts at sign-in. The desktop shortcut keeps working.'
    New-ExtraInfo 'chime' 'Chime hooks' 'Claude Code hooks' `
        'Plays a short sound when a Claude Code session finishes or needs input while you are away from the keyboard. Works without the toast hooks and without the dashboard.' `
        'Copies one script into %USERPROFILE%\.claude\hooks\chimeScripts and edits %USERPROFILE%\.claude\settings.json to add sound hooks (a Stop and a Notification entry), next to any hooks already there.' `
        'No sounds, and your Claude Code settings are left alone.'
    New-ExtraInfo 'toast' 'Toast hooks' 'Claude Code hooks' `
        'Shows a Windows toast when a Claude Code session needs input or finishes; clicking it focuses that repo''s VS Code window. Needs the BurntToast PowerShell module.' `
        'Copies the toast scripts into %USERPROFILE%\.claude\hooks, registers the claudecode:// protocol handler for your user, and edits %USERPROFILE%\.claude\settings.json to add Notification and Stop hooks.' `
        'No toasts, and your Claude Code settings are left alone.'
    New-ExtraInfo 'relay' 'Relay hook' 'Claude Code hooks' `
        'Lets you answer a live session''s permission prompts and questions from the Ledger dashboard, on this PC or another device. The dialog in your own console keeps working either way.' `
        'Copies the relay script into %USERPROFILE%\.claude\hooks\ledgerScripts and adds a PermissionRequest hook to %USERPROFILE%\.claude\settings.json with the backend port baked in. Reinstalling updates the port and refreshes the script, without adding the entry again.' `
        'Prompts can only be answered in your own console, and your Claude Code settings are left alone. An installed hook stays on its old port, so if the backend runs on another port, dashboard answers will not reach your sessions.'
    New-ExtraInfo 'lineage' 'Lineage hook' 'Claude Code hooks' `
        'Lets the dashboard show which session started which, for example a "claude -p" run from another session. It adds one short PowerShell start (about 0.3 s) to every Claude Code session start and never blocks one.' `
        'Copies one script into %USERPROFILE%\.claude\hooks\ledgerScripts and edits %USERPROFILE%\.claude\settings.json to add a session-start hook (a SessionStart entry). The hook records links in the history folder of the copy the extras target.' `
        'Sessions started by other sessions are listed on their own, and your Claude Code settings are left alone.'
    New-ExtraInfo 'handover' '/handover command' 'Claude Code commands' `
        'Typing /handover in an open Claude Code session makes it write its own handover note and save it to Follow-ups. It needs the Ledger''s MCP server to be connected to Claude Code (Settings explains how).' `
        'Copies one file, %USERPROFILE%\.claude\skills\handover\SKILL.md. No settings change, and a handover skill of your own is left as it is.' `
        'No /handover command. The Ledger can still write a handover for a session from its page.'
    New-ExtraInfo 'backup' 'History backup task' 'Scheduled' `
        'Runs api\backup_history.py every day at 14:00 so the session history database keeps growing even when the app is not running.' `
        'Registers a Task Scheduler task named "Ledger History Backup" that runs as you, without elevation.' `
        'History only grows while the app runs. Unticking the task once it is installed removes it.'
)

function Get-ExtraPlan {
    # What applying the checklist does: ticked and missing -> Install, ticked and installed ->
    # Reinstall, unticked and installed -> Remove; unticked and missing is left out. -State is the
    # output of Get-ExtraState and -Ticked the keys left ticked. Each list keeps the state's order.
    param([Parameter(Mandatory)][object[]]$State, [string[]]$Ticked = @())
    $install = @(); $reinstall = @(); $remove = @()
    foreach ($row in $State) {
        $isTicked = $Ticked -contains $row.Key
        if ($isTicked -and -not $row.Installed) { $install += $row.Key }
        elseif ($isTicked) { $reinstall += $row.Key }
        elseif ($row.Installed) { $remove += $row.Key }
    }
    return [PSCustomObject]@{ Install = $install; Reinstall = $reinstall; Remove = $remove }
}

function Get-ExtraSummaryLine {
    # The line under the checklist: what applying will install, reinstall and remove, and how many extras stay.
    param([Parameter(Mandatory)]$Plan, [Parameter(Mandatory)][int]$Total)
    $none = { param($keys) if (@($keys).Count -eq 0) { 'none' } else { @($keys) -join ', ' } }
    $changed = @($Plan.Install).Count + @($Plan.Reinstall).Count + @($Plan.Remove).Count
    return ('Will install: {0}  Will reinstall: {1}  Will remove: {2}  Unchanged: {3}' -f
        (& $none $Plan.Install), (& $none $Plan.Reinstall), (& $none $Plan.Remove), ($Total - $changed))
}

function Get-ExtraStatusText {
    # The state word beside a row: "installed", "not installed", and for the relay hook its port, or
    # "needs update" when that port is not the one the app uses (-AppPort, 0 when unknown).
    param([Parameter(Mandatory)]$Row, [int]$AppPort = 0)
    if (-not $Row.Installed) { return 'not installed' }
    if ($null -eq $Row.Port) { return 'installed' }
    if ($AppPort -gt 0 -and $Row.Port -ne $AppPort) { return "needs update (port $($Row.Port), app uses $AppPort)" }
    return "installed (port $($Row.Port))"
}

function Write-ExtraFrame {
    # One picture of the checklist: grouped rows with [x] / [ ] marks and a ">" on the highlighted
    # row, that row's three texts, and the summary line. Returns how many lines it printed.
    param($Catalog, $State, [string[]]$Ticked, [int]$Cursor, [int]$AppPort, [int]$Width = 0)
    $lines = New-Object System.Collections.Generic.List[string]
    $group = $null
    for ($i = 0; $i -lt $Catalog.Count; $i++) {
        if ($Catalog[$i].Group -ne $group) {
            $group = $Catalog[$i].Group
            $lines.Add("== $group")
        }
        $row = $State | Where-Object { $_.Key -eq $Catalog[$i].Key }
        $marker = if ($i -eq $Cursor) { '>' } else { ' ' }
        $box = if ($Ticked -contains $Catalog[$i].Key) { '[x]' } else { '[ ]' }
        $lines.Add(('{0} {1} {2,-30} {3}' -f $marker, $box, $Catalog[$i].Name, (Get-ExtraStatusText -Row $row -AppPort $AppPort)))
    }
    $current = $Catalog[$Cursor]
    $lines.Add('')
    $lines.Add("What it does:    $($current.Does)")
    $lines.Add("What it changes: $($current.Changes)")
    $lines.Add("If you leave out: $($current.Declining)")
    $lines.Add('')
    $lines.Add((Get-ExtraSummaryLine -Plan (Get-ExtraPlan -State $State -Ticked $Ticked) -Total $Catalog.Count))
    $lines.Add('Up/Down move, Space ticks, Enter applies, Esc cancels.')
    $printed = 0
    foreach ($line in $lines) {
        # In place, a line shorter than the last one's would leave its tail behind, so pad to the width.
        Write-Host $(if ($Width -gt 0) { $line.PadRight($Width - 1) } else { $line })
        $printed += if ($Width -gt 0) { [math]::Max(1, [math]::Ceiling($line.Length / ($Width - 1))) } else { 1 }
    }
    return $printed
}

function Read-ExtraSelection {
    # The tick-box checklist. -State is the output of Get-ExtraState; rows start ticked when
    # installed unless -Ticked gives the starting keys. -ReadKey returns the next key (an object with
    # a Key property named like ConsoleKey: UpArrow, DownArrow, Spacebar, Enter, Escape); the default
    # reads the console, and a test passes a scripted one. Redraws in place only with -Redraw (a real
    # console); otherwise each frame is printed in turn. Returns Cancelled and Ticked (the keys), and
    # a cancel gives back the starting ticks, so nothing changes.
    param(
        [Parameter(Mandatory)][object[]]$State,
        [object[]]$Catalog = $script:LedgerExtraCatalog,
        [int]$AppPort = 0,
        [string[]]$Ticked,
        [scriptblock]$ReadKey = { [Console]::ReadKey($true) },
        [bool]$Redraw = (Test-InteractiveConsole)
    )
    if (-not $PSBoundParameters.ContainsKey('Ticked')) { $Ticked = @($State | Where-Object { $_.Installed } | ForEach-Object { $_.Key }) }
    $start = @($Ticked)
    $current = @($Ticked)
    $cursor = 0
    $width = if ($Redraw) { [Console]::BufferWidth } else { 0 }
    $previousHeight = 0
    $top = if ($Redraw) { [Console]::CursorTop } else { 0 }
    while ($true) {
        if ($Redraw) { [Console]::SetCursorPosition(0, $top) }
        $height = Write-ExtraFrame -Catalog $Catalog -State $State -Ticked $current -Cursor $cursor -AppPort $AppPort -Width $width
        if ($Redraw) {
            for ($blank = $height; $blank -lt $previousHeight; $blank++) { Write-Host ''.PadRight($width - 1) }
            $top = [Console]::CursorTop - [math]::Max($height, $previousHeight)
            $previousHeight = $height
        }
        $pressed = & $ReadKey
        if ($null -eq $pressed) { throw 'The key reader returned no key.' }
        switch ([string]$pressed.Key) {
            'UpArrow'   { $cursor = [math]::Max(0, $cursor - 1) }
            'DownArrow' { $cursor = [math]::Min($Catalog.Count - 1, $cursor + 1) }
            'Spacebar'  {
                $key = $Catalog[$cursor].Key
                $current = if ($current -contains $key) { @($current | Where-Object { $_ -ne $key }) } else { @($current) + $key }
            }
            'Enter'  { return [PSCustomObject]@{ Cancelled = $false; Ticked = @($Catalog.Key | Where-Object { $current -contains $_ }) } }
            'Escape' { return [PSCustomObject]@{ Cancelled = $true; Ticked = $start } }
        }
    }
}

function Update-StaleRelayHook {
    # Offers to reinstall the relay hook when it points at a different backend port than the one in use.
    # With a console it asks first; with none, or with -Yes, it reinstalls and says so. Says nothing when
    # the hook is not installed or already current. Returns 'current', 'reinstalled' or 'declined'.
    # -Reinstall takes the port; -Ask takes the question and returns the answer.
    param(
        [int]$BackendPort,
        [scriptblock]$Reinstall,
        [string]$SettingsPath = (Join-Path $env:USERPROFILE '.claude\settings.json'),
        [switch]$Yes,
        [bool]$Interactive = (Test-InteractiveConsole),
        [scriptblock]$Ask = { param($question) Read-YesNo -Question $question }
    )
    $installedPort = Get-RelayHookPort -SettingsPath $SettingsPath
    if (($null -eq $installedPort) -or ($installedPort -eq $BackendPort)) { return 'current' }

    Write-Host "The relay hook is installed for backend port $installedPort, but the backend is on $BackendPort."
    if ($Interactive -and -not $Yes) {
        if (-not (& $Ask "Reinstall the relay hook for port $BackendPort?")) {
            Write-Host "Left the relay hook on port $installedPort; answering prompts from the dashboard won't work until it is reinstalled."
            return 'declined'
        }
    }
    & $Reinstall $BackendPort | Out-Null
    Write-Host "Reinstalled the relay hook for port $BackendPort."
    return 'reinstalled'
}

function Get-LedgerStartPlan {
    # What Start-Ledger.ps1 does, decided from the copy's role and whether a stable copy is installed:
    # which components to repair, whether a frontend runs of its own, whether the widget starts and
    # whether the relay hook is checked. -NoWidget beats -Widget. A dev copy beside an installed
    # stable copy leaves the relay hook (stable's) alone and starts no widget unless -Widget asks.
    param([string]$Root = $script:LedgerRepoRoot, [switch]$Widget, [switch]$NoWidget)
    $role = Get-LedgerRole -Root $Root
    $beside = ($role -eq 'dev') -and (Test-LedgerStableInstalled)
    $startWidget = (-not $NoWidget) -and ($Widget -or -not $beside)
    $ownFrontend = ($role -ne 'stable')
    $components = @('api')
    if ($ownFrontend) { $components += 'web' }
    if ($startWidget) { $components += 'widget' }
    return [PSCustomObject]@{
        Role           = $role
        OwnFrontend    = $ownFrontend
        StartWidget    = $startWidget
        CheckRelayHook = (-not $beside)
        Components     = $components
    }
}

function Get-LedgerStateDir {
    # The backend's .ledger folder, found the way app/core/data_dir.py does: LEDGER_DATA_DIR, else
    # <stable home>\data for the stable copy, else api\ in a checkout.
    param([string]$Root = $script:LedgerRepoRoot)
    $dataDir = [Environment]::GetEnvironmentVariable('LEDGER_DATA_DIR')
    if (-not $dataDir) {
        $dataDir = if ((Get-LedgerRole -Root $Root) -eq 'stable') { Join-Path (Get-LedgerStableHome) 'data' } else { Join-Path $Root 'api' }
    }
    return (Join-Path $dataDir '.ledger')
}

function Get-LedgerHistoryDir {
    # The backend's .history folder (it holds history.db and the lineage hook's session-links.jsonl),
    # found the same way as Get-LedgerStateDir.
    param([string]$Root = $script:LedgerRepoRoot)
    return (Join-Path (Split-Path (Get-LedgerStateDir -Root $Root) -Parent) '.history')
}
