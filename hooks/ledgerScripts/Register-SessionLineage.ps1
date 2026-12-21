<#
.SYNOPSIS
Claude Code SessionStart hook that records which session started which, for the Ledger dashboard.

.DESCRIPTION
Runs on every session start (startup, resume, clear, compact), reads the hook's JSON payload from
stdin and does two independent things with the payload's session_id:

  1. Hands the id down. When CLAUDE_ENV_FILE is set, it appends
         export LEDGER_PARENT_SESSION=<session_id>
     to that file. Claude Code sources the file before every command the session runs (Bash and
     PowerShell tools alike), so a `claude -p` started by such a command inherits the variable. This
     relies on CLAUDE_ENV_FILE, which Claude Code does not document as a stable interface; if it
     stops working, links stop being recorded and nothing else changes (see wiki/contributing/services/Hooks.md).
  2. Records a link. When the inherited $env:LEDGER_PARENT_SESSION is well-formed and differs from this
     session's own id, it appends one JSON line to -LinksFile:
         {"child": <own id>, "parent": <inherited id>, "at": <UTC ISO time>, "source": "hook"}
     A session that inherited its own id (a resume or compact inside the same session) records nothing.
     The file is read by the backend (app/repositories/db/links.py), which ignores malformed lines and
     counts a repeated (child, parent) once, and it is written here, so a link survives the dashboard
     being down.

  3. Records the terminal link. When -TerminalsFile is given, it appends one JSON line to it:
         {"session", "at", "cwd", "chain": [{"pid", "name", "start"}...], "vscode_pid"}
     The chain is the hook's chain of parent processes (nearest first, at most 12, UTC start times).
     The backend reads it to find the VS Code window the session runs in and bring it to the front
     (see wiki/contributing/services/Hooks.md). The latest line per session wins.

Whatever happens - no payload, a malformed id, an unwritable file - it prints NOTHING and exits 0. Claude
Code reads hook output, so silence keeps a session start exactly as it is without this hook.

Optional and dashboard-coupled, installed separately (see hooks/README.md). Meant to be run by Claude
Code as a SessionStart hook (see hooks\Install-ClaudeHooks.ps1 -IncludeLineage), not by hand.

.PARAMETER LinksFile
The file to append link lines to: session-links.jsonl in the history folder of the Ledger copy that
reads it. The installer bakes it in. Without it, no link is recorded (the id is still handed down).

.PARAMETER TerminalsFile
The file to append terminal-link lines to: session-terminals.jsonl beside the links file. The installer
bakes it in. Without it, no terminal link is recorded.

.PARAMETER StartPid
Test only: the process id the parent chain starts from. Defaults to this script's own process.

.PARAMETER Help
Show this help and exit (-h works too). Prints help only.
#>
param(
    [string]$LinksFile = '',
    [string]$TerminalsFile = '',
    [int]$StartPid = 0,
    [switch]$Help
)

$ErrorActionPreference = 'Stop'

if ($Help) {
    Get-Help $PSCommandPath -Detailed
    return
}

# Session ids are UUID-like; the same shape the relay hook and the API's routes accept. Anything else
# is never written into a shell file or the links file.
$idPattern = '^[A-Za-z0-9-]{1,64}$'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Get-ProcessChain {
    # Nearest parent first. One query for all processes; stops at a missing parent, a parent that
    # started after its child (the id was reused) or after 12 levels.
    param([int]$From)
    $all = @{}
    foreach ($p in (Get-CimInstance -ClassName Win32_Process -Property ProcessId, ParentProcessId, Name, CreationDate)) {
        $all[[int]$p.ProcessId] = $p
    }
    $chain = @()
    $current = $all[$From]
    while ($current -and $chain.Count -lt 12) {
        $parent = $all[[int]$current.ParentProcessId]
        if (-not $parent -or $parent.CreationDate -gt $current.CreationDate) { break }
        $chain += [ordered]@{
            pid   = [int]$parent.ProcessId
            name  = [string]$parent.Name
            start = ([DateTime]$parent.CreationDate).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
        }
        $current = $parent
    }
    return $chain
}

# A headless run the Ledger started itself (the checkpoint summariser) is recorded nowhere.
if ($env:LEDGER_HEADLESS) { exit 0 }

try {
    # UTF-8 explicitly: [Console]::In uses the OEM code page on Windows PowerShell 5.1.
    $reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8)
    $sessionId = [string]($reader.ReadToEnd() | ConvertFrom-Json).session_id
    if ($sessionId -notmatch $idPattern) { exit 0 }

    # Each job has its own try, so one that cannot write does not stop the other.
    if ($env:CLAUDE_ENV_FILE) {
        try {
            [System.IO.File]::AppendAllText($env:CLAUDE_ENV_FILE, "export LEDGER_PARENT_SESSION=$sessionId`n", $utf8NoBom)
        } catch {
            # Unwritable: this session's commands just won't pass the id down.
        }
    }

    $parentId = [string]$env:LEDGER_PARENT_SESSION
    if ($LinksFile -and $parentId -match $idPattern -and $parentId -ne $sessionId) {
        try {
            $folder = Split-Path -Parent $LinksFile
            if ($folder) { New-Item -ItemType Directory -Force -Path $folder | Out-Null }
            $link = [ordered]@{
                child  = $sessionId
                parent = $parentId
                at     = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
                source = 'hook'
            } | ConvertTo-Json -Compress
            [System.IO.File]::AppendAllText($LinksFile, "$link`n", $utf8NoBom)
        } catch {
            # Unwritable: this link is lost, the session starts as usual.
        }
    }

    if ($TerminalsFile) {
        try {
            $from = if ($StartPid -gt 0) { $StartPid } else { $PID }
            $vscodePid = 0
            [void][int]::TryParse([string]$env:VSCODE_PID, [ref]$vscodePid)
            $folder = Split-Path -Parent $TerminalsFile
            if ($folder) { New-Item -ItemType Directory -Force -Path $folder | Out-Null }
            $record = [ordered]@{
                session    = $sessionId
                at         = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
                cwd        = (Get-Location).Path
                chain      = @(Get-ProcessChain -From $from)
                vscode_pid = $vscodePid
            } | ConvertTo-Json -Compress -Depth 4
            [System.IO.File]::AppendAllText($TerminalsFile, "$record`n", $utf8NoBom)
        } catch {
            # Unwritable or no process query: no terminal link for this session.
        }
    }
} catch {
    # No payload, bad JSON...: silent, a session start is never blocked.
}
exit 0
