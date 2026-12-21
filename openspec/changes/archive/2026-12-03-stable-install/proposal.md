# Proposal

## Why

The Ledger the user relies on every day runs straight from the main checkout. Testing a change
means stopping it, running a branch in its place, then switching back. Two copies can't run side
by side: they share the global relay hook, the widget's single-instance lock and the Docker gateway
project. A dev start can even move the relay hook to itself without asking. The user wants a stable
copy that work in the repo can't disturb, and dev copies Claude can start and stop freely.

## What Changes

- **Stable copy.** A release package can be installed under `%LOCALAPPDATA%\Ledger`, outside every
  checkout. Each version gets its own folder, a `current` pointer selects the one in use, and the
  previous version is kept so the user can roll back.
- **Data outside the code.** The installed copy keeps its databases, settings and paired devices in
  `%LOCALAPPDATA%\Ledger\data`, which survives reinstalls. A new `LEDGER_DATA_DIR` setting moves all
  of the backend's state files at once. Unset, everything stays in `api/.ledger` and `api/.history`
  as today. The first install offers to copy the data over from a checkout.
- **Stable and dev roles.** A copy with a release manifest is the stable copy; any checkout is a dev
  copy. While a stable copy is installed, a dev start:
  - picks ports from 8510-8599 (stable uses 8501-8509);
  - never reinstalls the relay hook;
  - skips the widget unless asked.
  With no stable copy installed, a checkout behaves exactly as today.
- **Separate gateways.** Each copy runs its own Docker gateway project, so a dev backend starting or
  stopping can no longer close stable's gateway.
- **One process serves the page.** In the installed copy the backend also serves the prebuilt web
  page. Stable needs no Node and no `vite preview` for the dashboard. Dev keeps the vite servers.
- **Which copy am I looking at?** `/api/meta` reports the copy's role and version. The dashboard
  and the widget mark a dev copy so it can't be confused with stable.
- **Release packages from CI.** A GitHub Actions workflow builds a release zip on every pull
  request (a downloadable run artifact) and on every `v*` tag (attached to a GitHub release). The zip
  holds the prebuilt frontend, the built widget, the API source, the scripts and a manifest with its
  version and commit.
- **Extras point at stable.** Installing the extras (widget shortcut, autostart, hooks, backup task)
  from the installed copy points them at stable's folder and ports.

## Capabilities

### New Capabilities
- `stable-instance`: the stable and dev roles, where each copy keeps its data, its port range, its
  own gateway project, the backend serving the built page in the installed copy, and how a copy
  reports its role and version.
- `release-package`: the CI build of the release zip, its contents and manifest, and where PR
  and tag builds are published.

### Modified Capabilities
- `installer`: installs a release package as the stable copy with versioned folders, rollback and a
  one-time data import, and points the extras at the installed copy.
- `app-startup`: port ranges depend on the copy's role. A dev start doesn't reinstall the relay hook
  and skips the widget by default while a stable copy is installed.
- `desktop-widget`: in the installed copy the widget starts only the backend (which serves the
  page), and a dev copy's widget is marked as dev.

## Impact

- **Backend:**
  - state paths in `api/app/repositories/db/paths.py`, `settings_store.py`, `device_store.py`,
    `api/app/infra/file_drop.py` and `api/app/core/terminal_host.py`;
  - static serving and the page exemption in `api/app/main.py` and `api/app/core/security.py`;
  - the gateway project name in `api/app/infra/remote_system.py`;
  - role and version in the `/api/meta` router.
- **Scripts:**
  - `scripts/Ledger-Common.ps1`: role detection and port ranges;
  - `Start-Ledger.ps1`, `Stop-Ledger.ps1`, `Install-Ledger.ps1`;
  - `widget/Start-Widget.ps1`, `widget/Install-WidgetShortcut.ps1`;
  - `hooks/ledgerScripts/Install-HistoryBackupTask.ps1`.
- **Widget:** `widget/src/main/config.ts` and `supervisor.ts` (installed-copy launch), plus the dev
  marker.
- **Frontend:** a small dev marker in the app shell.
- **CI:** new `.github/workflows/release-package.yml` and a stdlib-only `scripts/build_release.py`
  with tests in `scripts/tests/`.
- **Docs:** `wiki/contributing/Setup-And-Run.md`, `wiki/contributing/services/Widget.md`,
  `wiki/contributing/services/Gateway.md`, `wiki/contributing/backend/Security.md`, and a new page on installing and
  releasing. CLAUDE.md's "API-only backend" line changes to say the installed backend also serves
  the built page.
- **Dependencies:** no new runtime dependency. The target machine still needs Python and Node,
  which it already has.
