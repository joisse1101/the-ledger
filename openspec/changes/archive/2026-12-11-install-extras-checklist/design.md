# Design

## Context

`Install-Ledger.ps1` runs in three stages: the release install (only from a package), the extras questions, and the extras install. The questions are seven `Read-ExtraChoice` calls, each answered by a per-extra switch (`ask`, `yes` or `no`) or by a prompt, and each extra is installed by its own script through `Install-Extra`. Only the relay hook is detected (`Get-RelayHookPort`). The uninstall scripts already exist: `widget/Uninstall-WidgetShortcut.ps1` (desktop and startup separately), `hooks/Uninstall-ClaudeHooks.ps1` (one switch per hook) and `hooks/ledgerScripts/Uninstall-HistoryBackupTask.ps1`.

Running the installer from `app\current` already skips the release stage (`$runsFromStableHome`). Running it from a checkout with a stable copy installed forwards every bound parameter to that copy, so new switch values reach it without extra work. See proposal.md for why.

## Goals / Non-Goals

**Goals:**
- One screen shows every extra and its state, and applying it installs, reinstalls or removes only what changed.
- The detection, the checklist's state handling and the apply step are plain functions that a test can call without a console.
- The existing install and uninstall scripts stay as they are and still ask nothing.

**Non-Goals:**
- Uninstalling the stable copy, or replacing part of an installed release. A release is one folder behind the `current` link, and replacing part of it would break rollback.
- Changing what each extra installs.

## Decisions

### Detection lives in `Ledger-Common.ps1`, one function per extra, returning a small state object

`Get-ExtraState` returns, for each extra, whether it is installed and, for the hooks, which copy of the app its command runs from. It reads: the `.lnk` in the Desktop and Startup folders (the existing `-DesktopPath` and `-StartupPath` parameters keep tests off the real ones); `settings.json` for entries naming `Send-ClaudeToast.ps1`, `Play-ClaudeChime.ps1`, `Relay-PermissionRequest.ps1` and `Register-SessionLineage.ps1`; and `Get-ScheduledTask` for the task name. `Get-RelayHookPort` stays and is reused for the relay hook's port.

The installers already find their own entries with the same script-name match, so detection and install agree on what "installed" means. An alternative was a record file written by the installer. It was rejected because it would miss anything installed before the file existed, such as the alpha installs already out there, and it could drift from the machine.

### The checklist is a pure state machine plus a thin console layer

`Read-ExtraSelection` takes the extras with their state, and a key reader (a script block returning the next key). The default reader wraps `[Console]::ReadKey`; tests pass a scripted list of keys, the way `-StubsFile` already replaces `Read-ImportSource`. Arrow keys move, space toggles, enter applies, escape cancels with nothing changed. The text for the highlighted row comes from one table of descriptions that replaces the seven inline blocks of "does / changes / declining" text.

Windows PowerShell 5.1 has no checkbox control. `Out-GridView -PassThru` was considered and rejected because it opens a separate window and is missing on some installs. A numbered list typed at `Read-Host` would also work and is easier to test, but it is not the "tick boxes" view that was asked for. The scripted key reader gives the same testability.

### Applying works from a plan, not from the screen

After the checklist, `Get-ExtraPlan` compares the wanted state with the detected one and returns three lists: install, reinstall and remove. An extra that is installed and ticked is reinstalled; one that is installed and unticked is removed; one that is not installed and ticked is installed; the rest are untouched. The summary line under the checklist and the final report both print this plan, so what the user saw is what runs. Removals are confirmed once, listing all of them. A declined confirmation drops the removals and still runs the installs.

### Switches keep their names and gain `remove`

`ValidateSet('ask','yes','no','remove')` on each switch, and `-Yes` still turns only `ask` into `yes`. Any switch still at `ask` puts that extra on the checklist; if all seven are answered, the checklist is skipped, which keeps the unattended path and its tests as they are. With no console, `ask` still means "leave it", as `Resolve-InstallChoice` does today. `remove` runs without a confirmation, because naming it on the command line is the confirmation.

### Autostart is no longer a follow-up question

Today autostart is asked only after the shortcut is accepted. On the checklist it is its own row. Ticking autostart without the shortcut is allowed, because the two shortcut files are independent and `Install-WidgetShortcut.ps1 -Startup` already works alone. The dependency check for the widget's packages still runs when either one is installed or reinstalled, because the startup entry also launches the widget.

### The same-version prompt sits before `Install-ReleasePackage`

When `$installing` is true and `Get-CurrentVersion` equals the package version, ask "Change extras only, or rebuild?" with extras only as the default. With no console or with `-Yes`, rebuild is kept, because a script that passed a package before expects the install it always got. Extras only sets `$installing` to false for the rest of the run and uses `app\current` as the extras root. A new `-ExtrasOnly` switch answers the question without a console.

### The relay hook is checked against the port in use, not against a copy

The installers copy each hook script into `%USERPROFILE%\.claude\hooks`, so a hook's command never names the copy that installed it, and only the relay hook's port and the lineage hook's links file leave any trace. Showing "installed from another copy" would work for at most two hooks, so it is dropped. What matters is that the relay hook has the port the app uses, because a stale port makes dashboard answers silently miss the session.

`Get-ExtraState` therefore returns the installed port for the relay row (from `Get-RelayHookPort`). The checklist compares it with the port the extras root resolves (`Resolve-BackendPort`, which reuses the port of a backend that is already answering) and shows `installed (port N)` or `needs update (port N, app uses M)`. An out-of-date relay hook is ticked, so applying reinstalls it. After a reinstall the installer reads the port back with `Get-RelayHookPort` and records a failure if it is not the requested one, and warns when no backend answers on it. With the relay switch at `no` the hook is left alone, and the installer warns when its port is out of date.

The port is resolved after the stable copy has started, which is already the order in `Install-ReleasePackage`, so it matches the backend that is actually running. `Start-Ledger.ps1` keeps its own offer to reinstall a stale hook.

## Risks / Trade-offs

- [Unticking removes by accident] → One confirmation listing exactly what will be removed, and removals are shown on their own line in the summary before anything runs.
- [A console where `ReadKey` fails, such as a redirected or embedded host] → The existing `Test-InteractiveConsole` check decides first; if it fails the checklist is not shown and the no-console rule applies.
- [The hook match is by script name, so a hand-edited entry could be mistaken for ours] → Same match the installers use today, so a false match means the installer would already have treated it as its own.
- [The removal of the toast hooks also removes the `claudecode://` handler, which the user may have registered another way] → The toast removal already does this today; the confirmation names it.
- [Many existing tests assume the one-at-a-time prompts] → They already pass every answer through switches with stdin closed, so most keep working; only tests that read the question text change.

## Migration Plan

No data moves. Nothing already installed is touched until the user applies a checklist that names it. Existing scripts and switch values keep their meaning, so a scheduled or saved command line still works. Rolling back is reverting the change; the extras it installed stay valid because they are installed by the same scripts as before.

## Open Questions

- Whether a "repair the app's dependencies" row belongs on the checklist later. It does not change this change's specs or tasks.
