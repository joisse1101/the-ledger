# Proposal

## Why

The installer asks about each extra (desktop shortcut, sign-in autostart, chime, toast, relay and lineage hooks, backup task) one question at a time, so the user cannot see the whole picture and an accidental "no" is easy to miss. It also cannot change one extra later: running it from a release package rebuilds the whole app (stops the backend, rebuilds the Python environment, reinstalls the widget packages) before the extras are even offered, and only the relay hook knows whether it is already installed. Nothing in the installer removes a single extra.

## What Changes

- Replace the one-at-a-time questions with one checklist of all extras. The user moves with the arrow keys, toggles with space and applies with enter. A line under the list says what will be installed, what will be removed and what stays as it is.
- Detect what is already installed on the machine (shortcut, sign-in autostart, each hook, backup task) and prefill the checklist from it. On a machine with nothing installed, nothing is ticked.
- Ticking an extra that is not installed installs it. Ticking an installed one reinstalls it, which refreshes its scripts and links. Unticking an installed one removes it, after one confirmation, using the extra's existing uninstall script. Unticking one that is not installed does nothing.
- Show the "what it does / what it changes / what declining means" text for the highlighted row, not before every row.
- When the package being run is the version already current, ask whether to change extras only (the default) or rebuild the app, so adding a forgotten extra no longer rebuilds the app.
- Each per-extra switch (`-Shortcut`, `-Autostart`, `-ChimeHooks`, `-ToastHooks`, `-RelayHook`, `-LineageHook`, `-BackupTask`) gains a `remove` answer, for unattended runs. `yes`, `no` and `ask` keep their meaning, and `no` still means leave it alone.
- With no console, behaviour stays as today: nothing is changed unless a switch or `-Yes` says so.

Out of scope, for a later change: uninstalling the stable copy itself (data kept unless `-RemoveData`), and replacing only the widget's or backend's files of an installed release.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `installer`: the extras are offered as one prefilled checklist instead of one question each; the installer detects installed extras; an extra can be reinstalled or removed on its own; an installed relay hook is no longer a special case; a same-version package run offers extras only.

## Impact

- `Install-Ledger.ps1`: the question block (`Read-ExtraChoice` calls and `Install-Extra`) is replaced by detection, the checklist and an apply step; the same-version prompt is added before the release install.
- `scripts/Ledger-Common.ps1`: new detection helpers for each extra (the relay hook's `Get-RelayHookPort` stays) and the checklist screen with a replaceable key reader.
- Reused unchanged: `widget/Uninstall-WidgetShortcut.ps1`, `hooks/Uninstall-ClaudeHooks.ps1` and `hooks/ledgerScripts/Uninstall-HistoryBackupTask.ps1`.
- Tests: `api/tests/test_install_ledger.py` and `api/tests/test_install_release.py` change for the new flow; `api/tests/test_ledger_common.py` covers the new helpers.
- Docs: the installer page in `wiki/Contributing/Install-And-Release.md`, `README.md` install section and the installer help text.
