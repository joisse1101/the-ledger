# Tasks

## 1. Detect installed extras

- [x] 1.1 Add `Get-ExtraState` to `scripts/Ledger-Common.ps1`: for each of the seven extras, whether it is installed. Read the desktop and startup `.lnk`, the `settings.json` entries by script name, and the scheduled task by name, all through parameters a test can point at a sandbox. Verify with tests in `api/tests/test_ledger_common.py` for each extra installed and not installed.
- [x] 1.2 Keep `Get-RelayHookPort` as it is and use it for the relay row of `Get-ExtraState`, which gets a `Port` field (the installed port, empty when not installed). Drop the `From` field and its tests: no copy label is shown. Verify the existing relay-port tests still pass and a new test reads the port from a relay entry.

## 2. The checklist screen

- [x] 2.1 Add one table of extras to `scripts/Ledger-Common.ps1` holding each extra's name, group and its does / changes / leaving-out text, moved from the seven inline blocks in `Install-Ledger.ps1`. Verify every extra has all three texts in a test.
- [x] 2.2 Add `Read-ExtraSelection` with a replaceable key reader: arrows move, space toggles, enter applies, escape cancels, the highlighted row's text and the install / remove / unchanged line update as keys arrive. Verify with tests that feed a scripted key list and check the returned selection and the printed lines, including escape changing nothing.
- [x] 2.3 Add `Get-ExtraPlan`, which compares the ticked extras with the detected state and returns the install, reinstall and remove lists. Verify with a test per case: ticked and missing, ticked and installed, unticked and installed, unticked and missing.

## 3. Apply the plan in the installer

- [x] 3.1 In `Install-Ledger.ps1`, accept `remove` on the seven switches, put every extra still at `ask` on the checklist (prefilled from `Get-ExtraState`), and skip the checklist when all seven are answered or there is no console. Verify with installer tests: all answered runs unattended as before, no console leaves unanswered extras alone, and the checklist's picks reach the plan.
- [x] 3.2 Replace the per-extra questions and `Install-Extra` calls with a run of the plan: install and reinstall through the existing install scripts, remove through `Uninstall-WidgetShortcut.ps1`, `Uninstall-ClaudeHooks.ps1` and `Uninstall-HistoryBackupTask.ps1`, with one confirmation listing the removals (none for a `remove` switch). For the relay hook, resolve the port after the app is running, show `needs update` when the installed port differs, tick it by default when it does, read the port back after a reinstall and mark it failed on a mismatch, and warn when the switch is `no` and the port is out of date. Make autostart its own row, and run the dependency check when the shortcut or autostart is installed or reinstalled. Verify with sandbox tests in `api/tests/test_install_ledger.py` for install, reinstall without duplicates, removal of one hook leaving the others, removal declined, `-Yes` never removing, relay reinstall updating the port, a port read back wrongly failing, and the out-of-date warning.
- [x] 3.3 Print the final summary from the plan, with installed, reinstalled, removed, unchanged and failed states, and keep the exit code 1 on a failure. Verify the summary lines in the same tests.
- [x] 3.4 Update the installer's `.SYNOPSIS`, `.DESCRIPTION`, parameter help and examples for the checklist and `remove`. Verify with `Get-Help .\Install-Ledger.ps1 -Detailed` showing no mention of one-at-a-time questions.

## 4. A package of the installed version

- [x] 4.1 Before `Install-ReleasePackage`, when the package version equals the current version, ask "change extras only, or rebuild?" with extras only as the default, add `-ExtrasOnly` to answer it, and keep rebuild when there is no console or `-Yes` is given. Choosing extras only must not stop the app or touch its folders. Verify with tests in `api/tests/test_install_release.py` using the mock package: extras only leaves the app untouched, rebuild rebuilds, a different version installs as before, and no console rebuilds.

## 5. Docs and the full check

- [x] 5.1 Update `wiki/Contributing/Install-And-Release.md` (the extras section, the same-version prompt, the `remove` answer) and the install section of `README.md`. Verify with `python scripts/check_docs.py` from the repo root.
- [x] 5.2 Run the checks one at a time: from `api/`, `pytest` for the installer and common-helper tests, then the full suite with the default temp folder, and `pytest ../scripts/tests`. Verify every command exits 0.

## Workflow follow-up

- Archive the change after review, which folds the delta into `openspec/specs/installer/spec.md`.
- Later change, not part of this one: uninstalling the stable copy, keeping data unless `-RemoveData`.
