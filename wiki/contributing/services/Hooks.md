# Hooks

This page explains the PowerShell scripts under `hooks/`: Windows toast notifications, the optional relay hook, the optional lineage hook, the chime script, the `/handover` command and the history backup task scripts. Read it to learn what each script does and how it is installed.

> Requirements live in `openspec/specs/toast-context-line/spec.md`, `openspec/specs/remote-session-control/spec.md`. This page describes how the code meets them, not what it must do.

A hook is a command Claude Code runs when an event happens, such as a notification or a stop.

## Toast hooks

### What they are

`hooks/scripts/` is a standalone utility, unrelated to the dashboard. It shows Windows toast notifications for Claude Code's `Notification` and `Stop` hook events. `Install-ClaudeHooks.ps1` and `Uninstall-ClaudeHooks.ps1` set them up on a machine and remove them. See `hooks/README.md` for how it works and the full install, uninstall and test steps.

### The dashboard's reach into it

`api/` runs `hooks/scripts/Open-ClaudeRepoWindow.ps1` for the open-repo action. See [API routes](../backend/API-Routes.md).

## Dashboard-coupled scripts

### What lives in `hooks/ledgerScripts/`

`hooks/ledgerScripts/` is the exception: optional scripts that are coupled to the dashboard. It is kept apart from `scripts/` because the scripts only make sense with this app.

It holds two Claude Code hooks: `Relay-PermissionRequest.ps1` and `Register-SessionLineage.ps1`. It also holds two plain Task Scheduler scripts, which are dashboard-coupled the same way but are not hooks at all.

## Relay hook

The relay hook is defined in the [Glossary](../../Glossary.md#relay-hook). Without it the dashboard cannot show or answer pending decisions.

### What it does

`Relay-PermissionRequest.ps1` is a `PermissionRequest` hook. It forwards each prompt Claude Code is about to show, a permission dialog or `AskUserQuestion`. It posts to `POST /api/sessions/{id}/decisions` on `127.0.0.1:<port>`. It then waits, so the dashboard can answer the prompt.

The hook is machine-wide, so it fires for every session, not just ones the dashboard shows.

### Which port it uses

The port is `-Port`, baked in by the installer from the shared port rules. Those rules are: parameter, root `.env`, saved port, first free port in 8501-8599. Otherwise it uses `$env:LEDGER_PORT`. Otherwise it uses 8501.

The port is baked into `settings.json`. When the backend moves to another port, `Start-Ledger.ps1` notices the mismatch and offers to reinstall the hook. It asks with a console. It reinstalls and says so without a console, or with `-Yes`.

### The silence rule

It must **print nothing at all** whenever it has no answer: empty stdout, exit 0. No answer means: backend down, no answer in time, or any error. Any output is a decision.

Silence leaves the terminal dialog as the only way to answer. That is exactly as if the hook were not installed.

### Installing it

`Install-Ledger.ps1` lists the toast hooks and the relay hook as separate rows on its extras checklist. The highlighted row says what it changes. It edits `settings.json`. The toast hooks also register the `claudecode://` handler, and unticking them removes it. An installed hook starts ticked, and leaving it ticked reinstalls it. See [Install and release](../Install-And-Release.md#the-extras-checklist).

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

### The silence rule

Like the relay hook, it must print nothing and exit 0 on every path: no payload, a malformed id, an unwritable env file or an unwritable links file. Each job is guarded on its own, so one that fails does not stop the other. Claude Code reads hook output, so silence keeps a session start unchanged.

### Dependencies and cost

Known: the handoff relies on `CLAUDE_ENV_FILE`, which Claude Code does not document as a stable interface. It was checked on one Windows machine on 2026-12-08, two levels deep, through both shell tools. If a Claude Code upgrade breaks it, links stop being recorded and nothing else breaks. Re-check it after upgrades.

The hook adds one PowerShell start (about 0.3 s) to every session start, so it is optional, and `Install-Ledger.ps1` says so before it asks.

### Installing it

`Install-Ledger.ps1 -LineageHook ask|yes|no` offers it. `Install-ClaudeHooks.ps1 -IncludeLineage` copies only `Register-SessionLineage.ps1` to `%USERPROFILE%\.claude\hooks\ledgerScripts\` and merges one `SessionStart` entry, matched by script name so a re-run updates it and never duplicates. `-LinksFile` sets the links path; without it the script uses this copy's history folder.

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

## The `/handover` command

### What it is

`hooks/ledgerSkills/handover/SKILL.md` is a Claude Code skill, not a hook. Typing `/handover`, with an optional note, in an open session makes that session write its own handover file in its project's memory folder and add its line to `MEMORY.md`. It then calls the Ledger's `save_handover` MCP tool with the session id, the file's name and the note. No second Claude run starts. Claude cannot start it by itself (`disable-model-invocation: true`).

The command needs the Ledger's [MCP server](../backend/MCP-Server.md) connected to Claude Code. Without it, or with the Ledger stopped, the file is still written and the reply says what to do. Typing `/handover` again saves that file.

The file has the same five sections and the same length limit as the Ledger's own handovers. `api/tests/test_handover_skill.py` holds the two together.

### The marker

The line `<!-- ledger-skill: handover -->`, alone on its line, marks the installed file as the Ledger's. A `skills\handover\SKILL.md` without it is the user's: it is not overwritten or removed, and the extra does not count as installed. Keep the line when you edit the skill.

### Installing it

`Install-Ledger.ps1 -HandoverCommand ask|yes|no|remove` offers it, and it is a row on the checklist. `Install-ClaudeHooks.ps1 -IncludeHandoverCommand -SkipToastHooks` copies the file to `%USERPROFILE%\.claude\skills\handover\SKILL.md` and does not touch `settings.json`. A re-run replaces the file with the current version. `Uninstall-ClaudeHooks.ps1 -IncludeHandoverCommand -SkipToastHooks` removes it, then the `handover` and `skills` folders when they are empty. Other skills stay.

The copy follows `%USERPROFILE%\.claude`, so it does not follow `CLAUDE_CONFIG_DIR`. An upgrade of the app does not update the installed file until the installer runs again.

## History backup task scripts

`Install-HistoryBackupTask.ps1` and `Uninstall-HistoryBackupTask.ps1` register and remove the Windows Scheduled Task. The task runs `api/backup_history.py` daily. See [Setup and run](../Setup-And-Run.md).

The task runs `pythonw.exe` (Python without a console) so no window flashes. Because nothing can be printed to a console, `backup_history.py` appends each run to `backup.log` beside `history.db`: a `Ledger: Backing up history...` line, then a success or failure line. A logging problem never fails the backup. If `pythonw.exe` is missing from the venv, the installer prints a warning and registers `python.exe`. A task registered earlier keeps `python.exe` until `Install-Ledger.ps1` is re-run and the backup task accepted. The installer's `-ScriptsDir` parameter is test-only.

They sit alongside the relay hook in the same folder. Unlike the relay hook, they are not Claude Code hooks at all. Nothing copies them anywhere or touches `settings.json`. They run directly from this checkout.

`Install-Ledger.ps1` is the install route; it offers the history backup task. The root `Start-Ledger.ps1` no longer installs it. `Stop-Ledger.ps1 -UninstallBackupTask` is the shortcut for removing the task.

They live here rather than in `api/` because they are PowerShell tooling specific to this app. They are not part of the Python backend itself.

## Headless runs of the Ledger

The relay, lineage and chime scripts exit at once, doing nothing, when the environment variable `LEDGER_HEADLESS` is set. The checkpoint summariser sets it on the `claude -p` runs it starts, so those runs are never relayed, linked or chimed. See [Live sessions and prompts](../backend/Live-Sessions-And-Prompts.md#checkpoint-summariser).
