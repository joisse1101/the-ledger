# Install and release

This page explains how a release package is built, how to publish one by tagging, and where to download a build from a pull request. A release package is a zip with everything needed to run the Ledger: the built web page and widget, the backend source, the scripts, the hooks and the gateway files.
## What is in a package

`scripts/build_release.py` copies an explicit include list into a staging folder `ledger-<version>/`, writes `ledger-release.json` at its root, and zips the folder's contents to `ledger-<version>.zip`. The zip has no wrapping folder. The script uses only the standard library.

The manifest holds three keys: `version`, `commit` (the commit built) and `builtAt` (UTC time).

The package holds:

- the built `web/dist` and `widget/dist`
- the widget's `package*.json`, `assets/`, `scripts/`, start and shortcut scripts, and `workouts/` without `mine/`
- `api/app`, `api/backup_history.py`, `api/requirements.txt` and `api/pyproject.toml`
- `hooks/`, `gateway/`, `scripts/Ledger-Common.ps1`, the three root scripts and `.env.example`

It never holds tests, `node_modules`, `.venv`, `.ledger`, `.history`, `.env` or `.git`, so no user data or state ships. The include and exclude lists are the `INCLUDE` and `EXCLUDED_NAMES` constants in the script.

A package the app imports at runtime goes in `api/requirements.txt`, not only in the dev requirements file, because the installed copy installs from `requirements.txt` alone; `api/tests/test_runtime_requirements.py` checks it by reading the imports of the backend.

## Build one locally

Build the web page and the widget first. The script stops with a message and a non-zero exit when `web/dist` or `widget/dist` is missing.

```powershell
cd web; npm run build
cd ../widget; npm run build
cd ..
python scripts/build_release.py --version pr-0-local --out .scratch/release
```

`--commit` defaults to `git rev-parse HEAD`. The script prints the staging folder and the zip it wrote. Tests for it are in `scripts/tests/test_build_release.py`.

## Pull request builds

`.github/workflows/release-package.yml` runs on every push to a pull request. It builds the web page and the widget, then runs the script with `--version pr-<number>-<7-character commit>`. It uploads the staging folder as an artifact named `ledger-<version>`. A failed build fails the run and uploads nothing.

Because the artifact is the folder, GitHub serves it as one zip that already has the package's files at its root.

To download one:

1. Open the pull request's Checks tab, then the `release-package` run, and download the artifact from the Artifacts list at the bottom of the run page.
2. Or run `gh run list --workflow release-package.yml --branch <branch>` to find the run id, then `gh run download <run-id> --name ledger-<version>`.

A download needs a GitHub sign-in, and artifacts expire after 90 days by default.

## Publish a release

Push a tag that starts with `v`. The tag `v1.4.0` builds version `1.4.0`.

```powershell
git tag v1.4.0
git push origin v1.4.0
```

The workflow builds the package, creates the GitHub release for the tag when it does not exist, and attaches `ledger-1.4.0.zip` with `gh release upload --clobber`, so pushing the same tag again replaces the zip. Only the publish job has `contents: write`; the build job, which runs the repo's code, is read-only.

## Install the stable copy

`Install-Ledger.ps1` installs a release package as the **stable copy**, the one that runs from outside every checkout. The stable home is `LEDGER_STABLE_HOME`, or `%LOCALAPPDATA%\Ledger` when that is unset. See [Setup and run](Setup-And-Run.md#stable-and-dev-copies) for the roles.

The stable home holds these folders and files:

- `app\<version>\` is one installed release, with its own `api\.venv` and `widget\node_modules`.
- `app\current` is a directory junction (a folder link that needs no admin rights) to the version in use.
- `app\previous.txt` names the kept previous version.
- `data\` holds `.ledger` and `.history`, the backend's state. The installer never deletes it.
- `.env`, `.ledger-ports.json` and `.ledger-run.json` sit in the stable home itself, so they survive upgrades and rollbacks.

Give the installer the zip, or the folder you extracted it to:

```powershell
.\Install-Ledger.ps1 -Release C:\Users\me\Downloads\ledger-1.4.0.zip
```

Running `Install-Ledger.ps1` from an extracted package with no arguments installs that package the same way. The installer needs Python and Node, like `Start-Ledger.ps1`, because it prepares the backend's environment and the widget's packages.

The steps, in order:

1. It reads `ledger-release.json` from the package. The `version` must be present and usable as a folder name (letters, digits, `.`, `_` and `-`, and not `current`). Nothing is changed until this passes.
2. It warns when a backend started from a checkout holds a port in 8501-8509.
3. It stops the stable copy that is running, with that version's `Stop-Ledger.ps1`, and closes a stable widget that a shortcut started.
4. It extracts the package into `app\<version>`, emptying that folder first if it exists.
5. It runs the dependency repair in that folder for `api` and `widget`.
6. On success it points `app\current` at the new folder, records the old current version in `previous.txt`, and deletes every other version folder.
7. On the first install it offers the data import (below).
8. It starts the stable copy.
9. It shows the extras checklist (below), run from `app\current`.

If step 4 or 5 fails, the installer says what failed, deletes the new folder (never the one `current` points at), restarts the old current version and exits with code 1. A failed first install leaves no stable copy.

## Upgrade, reinstall and roll back

An upgrade is the same command with a newer package. The version that was current becomes the kept previous version, and the one before it is deleted, so at most two versions are on disk. Installing 1.6.0 over 1.5.0 with 1.4.0 kept removes 1.4.0.

Running the installer from a package whose version is already current first asks whether to change the extras only or to rebuild. Extras only is the default. It stops nothing, rebuilds nothing and leaves `app\`, `data\` and `previous.txt` alone, then goes straight to the extras checklist. `-ExtrasOnly` answers the question without asking. With no console, or with `-Yes`, the answer is rebuild, because a script that passed a package before expects the install it always got. A package of a different version installs as before and never offers extras only, and `-ExtrasOnly` is then ignored with a line saying so.

Rebuilding the version that is already current replaces it in place: its folder is emptied, extracted again and repaired. Because that folder is the one `current` points at, a failed rebuild cannot keep it. The installer then points `current` at the kept previous version, deletes the broken folder, clears `previous.txt` and restarts the previous version. With no previous version it says so and exits with code 1, and `current` is left as it was.

`-Rollback` stops the stable copy, makes the kept previous version current, records the version it left as the new previous one, and starts it. Run it again to go forward. It uses the same data. With no previous version, or no stable copy, it says so, changes nothing and exits with code 1.

```powershell
.\Install-Ledger.ps1 -Rollback
```

## Import data from a checkout

On the first install the stable data folder is empty, so a stable dashboard would show no history. `-ImportDataFrom <checkout>` copies that checkout's `api\.ledger` and `api\.history` into `<stable home>\data`:

```powershell
.\Install-Ledger.ps1 -Release ledger-1.4.0.zip -ImportDataFrom C:\Users\me\repos\the-ledger
```

The import copies and never moves, so the checkout is unchanged. It skips `terminal-host.json` and the terminal host logs, which an older version's host process left in the checkout (this version has no host). It runs only while `data\.ledger` and `data\.history` hold no files, so a data folder with data is never touched and a second run offers nothing.

With a console and no `-ImportDataFrom`, the installer asks for a checkout folder, and an empty answer skips the import. With `-Yes` or with no console, nothing is imported unless `-ImportDataFrom` is given. Stop the checkout's backend first, so its databases are not being written while they are copied.

## The extras checklist

The installer shows one checklist of the eight extras: the widget shortcut, starting the widget at sign-in, the chime hooks, the toast hooks, the relay hook, the lineage hook, the [`/handover` command](services/Hooks.md#the-handover-command) and the daily history backup task. Rows start ticked for what is already installed, so the screen is the current state. Each row says `installed` or `not installed`. The relay hook row reads `installed (port N)` when its port matches the app, or `needs update (port N, app uses M)` when it does not, and a hook that needs an update starts ticked. The highlighted row says what the extra does, what it changes on the machine and what leaving it out means.

Up and Down move, Space ticks, Enter applies and Esc cancels with nothing changed. A summary line before anything runs says how many extras will be installed, reinstalled and removed, and how many stay as they are.

What each row does when applied:

- Ticked and not installed: installed.
- Ticked and installed: reinstalled, so its scripts, links and port are current. Nothing is duplicated and the app is not stopped or rebuilt.
- Unticked and installed: removed, after one confirmation that lists every removal. Removing the toast hooks also removes the `claudecode://` handler. If you decline, nothing is removed and the installs still run.
- Unticked and not installed: untouched.

The relay hook has the backend port baked in. The checklist compares its port with the one the app uses now (a backend that already answers on its port wins). After a reinstall the installer reads the port back from the Claude Code settings file and fails the run if it is not the requested one. With the relay switch at `no`, an out-of-date hook is left alone and the installer warns that dashboard answers will not reach sessions until it is reinstalled.

Each extra has a switch (`-Shortcut`, `-Autostart`, `-ChimeHooks`, `-ToastHooks`, `-RelayHook`, `-LineageHook`, `-HandoverCommand`, `-BackupTask`) that takes `ask`, `yes`, `no` or `remove`. `no` leaves the extra alone, and `remove` removes it with no question, because naming it on the command line is the confirmation. The checklist appears only when a console exists and at least one switch is at `ask`; with every switch answered the run is unattended. With no console, an extra at `ask` is left alone. `-Yes` turns each `ask` into `yes` and never removes anything. Uninstalling the stable copy itself is not part of this.

Not verified: the checklist's redraw in place has been tested only with scripted keys, not on a real console.

## Extras follow upgrades

The extras run from `app\current`. The shortcut, the startup entry and the backup task therefore point through the junction and keep working after an upgrade or rollback without being reinstalled. The relay hook is installed for the stable copy's backend port, so the checklist marks it `needs update` when that port changes.

When a stable copy is installed and the installer runs from a checkout with no `-Release`, it hands the extras to `<stable home>\app\current\Install-Ledger.ps1` and passes its switches on, so the extras always target the stable copy.

## Move from running out of the main checkout

These steps are for the person who has been running the app from the main checkout.

1. Run `Stop-Ledger.ps1` in the main checkout. The installer warns when a backend from a checkout still holds 8501-8509.
2. Run `Install-Ledger.ps1 -Release <zip> -ImportDataFrom <main checkout>` and accept the extras you want. Shortcuts, hook entries and the backup task are updated in place and now point at `app\current`.
3. A checkout that saved port 8501 moves to 8510 or above the next time it starts, because a stable copy is installed.

To go back to running from a checkout only, run `Install-Ledger.ps1` from the checkout after deleting `<stable home>\app`, then reinstall the extras. Delete `<stable home>\data` only if you no longer want that history.

## Test hooks

`-StubsFile <script>` is for the tests. The script is dot-sourced after the installer's helpers, so it can replace `Invoke-StableStop`, `Invoke-StableStart`, `Invoke-InstallerDependencyRepair`, `Get-CheckoutBackendPorts` and `Read-ImportSource`. For the checklist it can also replace `Test-InteractiveConsole` (is there a console), `Read-ExtraSelection` (the checklist, which takes a scripted list of keys) and `Read-ExtrasOrRebuild` (the same-version question). The tests in `api/tests/test_install_release.py` use it, with a mock package built by `build_release.py`, so nothing is installed, started or stopped.
