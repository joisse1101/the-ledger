# Hooks

This page explains the PowerShell scripts under `hooks/`: Windows toast notifications, the optional relay hook, the optional lineage hook, the chime script and the history backup task scripts. Read it to learn what each script does and how it is installed.

> Requirements live in `openspec/specs/toast-context-line/spec.md`, `openspec/specs/remote-session-control/spec.md`. This page describes how the code meets them, not what it must do.

A hook is a command Claude Code runs when an event happens, such as a notification or a stop.

## Toast hooks

### What they are

`hooks/scripts/` is a standalone utility, unrelated to the dashboard. It shows Windows toast notifications for Claude Code's `Notification` and `Stop` hook events. `Install-ClaudeHooks.ps1` and `Uninstall-ClaudeHooks.ps1` set them up on a machine and remove them. See `hooks/README.md` for how it works and the full install, uninstall and test steps.

### The dashboard's reach into it

`api/` runs `hooks/scripts/Open-ClaudeRepoWindow.ps1` for the open-repo action. See [API routes](../Backend/API-Routes.md).

## Dashboard-coupled scripts

### What lives in `hooks/ledgerScripts/`

`hooks/ledgerScripts/` is the exception: optional scripts that are coupled to the dashboard. It is kept apart from `scripts/` because the scripts only make sense with this app.

It holds two Claude Code hooks: `Relay-PermissionRequest.ps1` and `Register-SessionLineage.ps1`. It also holds two plain Task Scheduler scripts, which are dashboard-coupled the same way but are not hooks at all.

## Relay hook

The relay hook is defined in the [Glossary](../Glossary.md#relay-hook). Without it the dashboard cannot show or answer pending decisions.

### What it does

`Relay-PermissionRequest.ps1` is a `PermissionRequest` hook. It forwards each prompt Claude Code is about to show, a permission dialog or `AskUserQuestion`. It posts to `POST /api/sessions/{id}/decisions` on `127.0.0.1:<port>`. It then waits, so the dashboard can answer the prompt.

The hook is machine-wide, so it fires for every session, not just ones the dashboard shows.

It exits at once, printing nothing, when the environment variable `LEDGER_PORTAL_SESSION` is set. The Ledger's session host sets it on portal sessions, which register their own prompts, so the prompt is not relayed twice.

### Which port it uses

The port is `-Port`, baked in by the installer from the shared port rules. Those rules are: parameter, root `.env`, saved port, first free port in 8501-8599. Otherwise it uses `$env:LEDGER_PORT`. Otherwise it uses 8501.

The port is baked into `settings.json`. When the backend moves to another port, `Start-Ledger.ps1` notices the mismatch and offers to reinstall the hook. It asks with a console. It reinstalls and says so without a console, or with `-Yes`.

### The silence rule

It must **print nothing at all** whenever it has no answer: empty stdout, exit 0. No answer means: backend down, no answer in time, or any error. Any output is a decision.

Silence leaves the terminal dialog as the only way to answer. That is exactly as if the hook were not installed.

### Installing it

`Install-Ledger.ps1` lists the toast hooks and the relay hook as separate rows on its extras checklist. The highlighted row says what it changes. It edits `settings.json`. The toast hooks also register the `claudecode://` handler, and unticking them removes it. An installed hook starts ticked, and leaving it ticked reinstalls it. See [Install and release](../Contributing/Install-And-Release.md#the-extras-checklist).

`Install-Ledger.ps1` calls `Install-ClaudeHooks.ps1`, which installs the relay separately from the toast hooks. `-IncludeSessionControl` installs the relay. Add `-SkipToastHooks` for the relay alone.

The install does three things:

- It copies the script to `%USERPROFILE%\.claude\hooks\ledgerScripts\`.
- It merges the `PermissionRequest` entry into `settings.json`. That entry has an empty matcher and `timeout` 1810s, kept above the script's own 1805s wait.
- It removes the legacy `PreToolUse` relay entry an earlier version of this feature installed.

`Uninstall-ClaudeHooks.ps1 -IncludeSessionControl` removes just the relay entries.

### What was verified

Known: behavior was verified against Claude Code 2.1.281.

- The hook runs alongside the dialog.
- A late hook result is discarded.
- `updatedInput.answers` answers an `AskUserQuestion`.

To do: re-check this after a Claude Code upgrade. See `hooks/README.md` section 6.

## Lineage hook

### What it does

`Register-SessionLineage.ps1` is a `SessionStart` hook with an empty matcher, so it runs on startup, resume, clear and compact. It lets the dashboard show a session started by another session, such as a `claude -p` run from a shell command, as a child of that session. It does two independent jobs with the `session_id` in its stdin payload.

- **Passes the id down.** When `CLAUDE_ENV_FILE` is set, it appends `export LEDGER_PARENT_SESSION=<session_id>` to that file. Claude Code runs that file before each command a session runs, through its Bash tool and its PowerShell tool, so a `claude` started by such a command inherits the variable.
- **Records a link.** When the inherited `LEDGER_PARENT_SESSION` is well-formed and differs from the hook's own session id, it appends one JSON line `{"child", "parent", "at", "source"}` to `session-links.jsonl`. A resumed session that inherited its own id records nothing, and a repeated link is counted once by the reader.

The hook writes the file itself rather than posting to the backend, so a link survives the dashboard being down. The backend reads the file in `api/app/repositories/db/links.py`, skips malformed lines and ignores a link that would make a session its own ancestor.

### Where the links go

The file is `session-links.jsonl` in the history folder of the copy that reads it: `<stable home>\data\.history` for a stable copy, `api\.history` for a checkout, or `LEDGER_DATA_DIR`'s `.history`. The installer bakes the path into the hook command as `-LinksFile`. With a stable copy installed, `Install-Ledger.ps1` points it at the stable copy's folder even when it runs from a checkout.

A Ledger terminal drops `LEDGER_PARENT_SESSION` from the environment it starts sessions in (`PARENT_SESSION_MARKERS` in `api/app/terminal_host/sessions.py`), so a session started from a Ledger terminal is not linked to the session the Ledger itself was started from.

### The silence rule

Like the relay hook, it must print nothing and exit 0 on every path: no payload, a malformed id, an unwritable env file or an unwritable links file. Each job is guarded on its own, so one that fails does not stop the other. Claude Code reads hook output, so silence keeps a session start unchanged.

### Dependencies and cost

Known: the handoff relies on `CLAUDE_ENV_FILE`, which Claude Code does not document as a stable interface. It was checked on one Windows machine on 2026-12-08, two levels deep, through both shell tools. If a Claude Code upgrade breaks it, links stop being recorded and nothing else breaks. Re-check it after upgrades.

The hook adds one PowerShell start (about 0.3 s) to every session start, so it is optional, and `Install-Ledger.ps1` says so before it asks.

### Terminal link

A third job of the same hook records where a session runs, so the Timeline's Open in terminal button can bring its window forward. When `-TerminalsFile` is given, the hook appends one JSON line `{session, at, cwd, chain, vscode_pid}` to `session-terminals.jsonl`, beside `session-links.jsonl`. `chain` is the hook's parent processes, nearest first, at most 12, each with `pid`, `name` and a UTC `start`. It comes from one `Win32_Process` query and stops at a missing parent or one that started after its child (a reused id). `vscode_pid` is `VSCODE_PID` when set. The latest line per session wins. `-StartPid` is test-only.

`POST /api/sessions/{id}/focus-terminal` takes the topmost `Code.exe` or `Code - Insiders.exe` in the chain, which is the process that owns every VS Code window, and runs `hooks/ledgerScripts/Focus-VSCodeWindow.ps1` from the checkout. The script checks that the process still has the recorded start time, picks its visible window whose title contains the session's folder name, restores it if minimized and brings it forward. Exit 0 is focused, 2 is process gone or changed, 3 is no window. With several windows and no title match it focuses none. It never selects a terminal tab inside the window, because no VS Code extension is shipped. Windows only; Cursor and other editors are not matched. Known: the single-main-process behavior was checked on one machine. To do: re-check after VS Code upgrades.

### Installing it

`Install-Ledger.ps1 -LineageHook ask|yes|no` offers it. `Install-ClaudeHooks.ps1 -IncludeLineage` copies only `Register-SessionLineage.ps1` to `%USERPROFILE%\.claude\hooks\ledgerScripts\` and merges one `SessionStart` entry, matched by script name so a re-run updates it and never duplicates. `-LinksFile` sets the links path and `-TerminalsFile` the terminal-link path (default: beside the links file); without them the script uses this copy's history folder.

`Uninstall-ClaudeHooks.ps1 -IncludeLineage` removes that entry and script and leaves the links file, which is the dashboard's record. The relay uninstall keeps the lineage script while its entry is still registered, because the two share the folder.

## Chime script

### What it is

`hooks/chimeScripts/Play-ClaudeChime.ps1` is the **chime script**. It plays a short Windows sound when a session needs you, only while you are away. Like the toast hooks, it is machine-wide and has nothing to do with the dashboard.

### Installing it

`Install-ClaudeHooks.ps1 -IncludeChimes` copies it to `%USERPROFILE%\.claude\hooks\chimeScripts\`. It merges one `Stop` entry (`-Kind done`) and one `Notification` entry (`-Kind needs-input`). Both entries have an empty matcher. They are matched by script name, so a re-run updates the path and never duplicates.

Add `-SkipToastHooks` for chimes alone: no toast script, no BurntToast, no `claudecode://` handler.

`Uninstall-ClaudeHooks.ps1 -IncludeChimes` removes just those entries. Toast and your own hooks stay. It also removes the folder with its state files and any AFK flag. The folder is separate from `scripts/` because the toast uninstall deletes every file listed there. See `hooks/README.md` section 7.

### How it behaves

**Two kinds.** `-Kind done` (for the `Stop` event) plays Asterisk. `-Kind needs-input` (for the `Notification` event) plays Hand. Any other kind does nothing. Both sounds follow the Windows sound scheme. Some Windows 11 schemes map Asterisk and Exclamation to the same file, which is why needs-input uses Hand. If the two chimes sound alike, check Sound settings.

**Away rule.** Away means no keyboard or mouse input for 300 seconds or more (`GetLastInputInfo`). Away also means a valid `afk.flag` in the state folder: a UTC expiry time still in the future. If Windows will not report idle time, you count as away. A missing, garbled or past-due flag counts as no flag. A present user leaves no state behind.

**Merge rule.** Alerts within 5 seconds make one sound. Each kind keeps a timestamp file in the state folder, guarded by a named mutex. `done` is skipped after any recent sound. `needs-input` is skipped only after a recent `needs-input`, so a finish never hides a request for input. If the mutex or the folder is unusable, the sound plays.

**Silence contract.** The script prints nothing and exits 0 on every path, so it cannot disturb Claude Code. The sound plays from a child PowerShell started through `CreateProcess` with no console (`CREATE_NO_WINDOW`), so no window opens, even when Windows Terminal is the default terminal. A hidden window style is not enough there. The child also inherits no handles. A child started through .NET's `Process.Start` inherits the pipes Claude Code reads the hook through, which keeps the hook looking unfinished until the sound ends. The child sets its window title to `Ledger: Playing chimes...` and prints the same line, so a window that still slips through can be traced. The hook itself prints nothing.

### Test-only parameters

- `-DryRun` prints `play`, `skip-present` or `skip-merged` instead of playing.
- `-IdleSeconds` replaces the idle clock; negative means unreadable.
- `-StateDir` replaces the state folder.
- `-PlayerPath` replaces the program that plays the sound.

`api/tests/test_chime_hook.py` uses all four with throwaway folders. No sound plays and the real state is never touched.

### Unchecked by ear

Tests cover the decisions, not the sound. Unchecked: that the two sounds differ and are audible. A person must listen on a real machine to check this.

## History backup task scripts

`Install-HistoryBackupTask.ps1` and `Uninstall-HistoryBackupTask.ps1` register and remove the Windows Scheduled Task. The task runs `api/backup_history.py` daily. See [Setup and run](../Contributing/Setup-And-Run.md).

The task runs `pythonw.exe` (Python without a console) so no window flashes. Because nothing can be printed to a console, `backup_history.py` appends each run to `backup.log` beside `history.db`: a `Ledger: Backing up history...` line, then a success or failure line. A logging problem never fails the backup. If `pythonw.exe` is missing from the venv, the installer prints a warning and registers `python.exe`. A task registered earlier keeps `python.exe` until `Install-Ledger.ps1` is re-run and the backup task accepted. The installer's `-ScriptsDir` parameter is test-only.

They sit alongside the relay hook in the same folder. Unlike the relay hook, they are not Claude Code hooks at all. Nothing copies them anywhere or touches `settings.json`. They run directly from this checkout.

`Install-Ledger.ps1` is the install route; it offers the history backup task. The root `Start-Ledger.ps1` no longer installs it. `Stop-Ledger.ps1 -UninstallBackupTask` is the shortcut for removing the task.

They live here rather than in `api/` because they are PowerShell tooling specific to this app. They are not part of the Python backend itself.

## Headless runs of the Ledger

The relay, lineage (which also records the terminal link) and chime scripts exit at once, doing nothing, when the environment variable `LEDGER_HEADLESS` is set. The checkpoint summariser sets it on the `claude -p` runs it starts, so those runs are never relayed, linked or chimed. See [Live sessions and prompts](../Backend/Live-Sessions-And-Prompts.md#checkpoint-summariser).
