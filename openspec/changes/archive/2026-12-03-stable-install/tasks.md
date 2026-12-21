# Tasks

## 1. Backend: role and data folder

- [x] 1.1 Add `api/app/core/instance.py`. It reads `ledger-release.json` at the repo root to work out the role (stable or dev), version and commit. It also works out the stable home (`LEDGER_STABLE_HOME`, else `%LOCALAPPDATA%\Ledger`) and whether a stable copy is installed. Verify with new tests in `api/tests/core/` that use manifests under pytest's temp folder, and with `test_layers.py` passing.
- [x] 1.2 Add `api/app/core/data_dir.py`. It returns the folder in this order: `LEDGER_DATA_DIR`, then `<stable home>\data` for stable, then `api/`. Build every state path from it: `repositories/db/paths.py`, `settings_store.py`, `device_store.py`, `infra/file_drop.py` and `core/terminal_host.py`. Keep the per-file env overrides winning. Verify with tests that a given folder receives every state file, that nothing lands under `api/`, and that unset behaves as before. The existing `cd api; pytest` must pass.
- [x] 1.3 Update `wiki/contributing/backend/Data-Layer.md` and `wiki/contributing/backend/History-Store.md` with the data folder setting and its defaults. Verify with `python scripts/check_docs.py`.

## 2. Backend: per-copy gateway project

- [x] 2.1 Make `remote_system` pass `-p ledger-stable`, or `-p ledger-dev-<8 hex of sha1(repo root)>` for dev, on every `docker compose` call. Have it read `.env` from the copy's config root (the stable home for stable). Verify with tests on the built command line and the `.env` lookup, using a fake process runner.
- [x] 2.2 Make `stop_leftovers` touch only the copy's own project. In stable it also brings down the old `gateway` project once. Verify with a test that a dev copy's cleanup never names `ledger-stable` or `gateway`.
- [x] 2.3 Update `wiki/contributing/services/Gateway.md` with the per-copy project names. Verify with `python scripts/check_docs.py`.

## 3. Backend: serve the built page in stable

- [x] 3.1 In `api/app/main.py`, when the role is stable and `web/dist/index.html` exists, serve the built files after all routers. Any non-API GET that matches no file returns `index.html`, and `/api/*` never falls through. Verify with `test_main.py` tests that use a fake `dist` folder: a deep link returns the page, an unknown `/api/x` returns 404, and a dev role serves no page.
- [x] 3.2 In `api/app/core/security.py`, let GET and HEAD requests outside `/api/` through without the token, while keeping the loopback-Host and CSRF checks. Verify with tests that a non-local page GET succeeds, that a non-local `/api/meta` without the token still gets 401, and that a non-local POST to a page path is refused.
- [x] 3.3 In stable, make the frontend port equal the backend port, so Remote mode's `frontend_up()` holds and `start_frontend` is never called. Verify with a remote-gateway test that stable Remote mode starts no frontend process.
- [x] 3.4 Update `wiki/contributing/backend/Security.md` and `wiki/contributing/backend/API-Routes.md` with the page exemption and the stable page serving. Change CLAUDE.md's "API-only FastAPI backend" line to say the installed backend also serves the built page. Verify with `python scripts/check_docs.py`.

## 4. Role and version in meta and the dashboard

- [x] 4.1 Add `instance: {role, version, commit}` to the `/api/meta` response and its schema. Verify with a route test for each role.
- [x] 4.2 Show a "dev" pill beside the app name on every page when meta says dev, and the version in the app name's tooltip for stable (`web/src/components/Nav.tsx`, and the meta type in `web/src/api/`). Verify with Vitest tests in `Nav.test.tsx` for both roles. `cd web; npm test` and `npm run build` must pass.
- [x] 4.3 Update `wiki/contributing/frontend/Shell-And-Theme.md` with the dev mark and the version tooltip. Verify with `python scripts/check_docs.py`.

## 5. Scripts: role, config root and port ranges

- [x] 5.1 Add to `scripts/Ledger-Common.ps1` the functions that work out the role, the stable home, whether a stable copy is installed, and the config root. Point `.env`, `.ledger-ports.json` and `.ledger-run.json` at the config root. Verify with `api/tests/test_ledger_common.py` cases that use `LEDGER_STABLE_HOME` under pytest's temp folder.
- [x] 5.2 Make the port range depend on the role: 8501-8509 for stable, 8510-8599 for dev while a stable copy is installed, 8501-8599 otherwise. Make `Resolve-LedgerPort` ignore saved ports outside the range. Verify with `test_ledger_common.py` cases for each range, for a saved 8501 being dropped in dev, and for explicit and `.env` ports winning.
- [x] 5.3 Update `Start-Ledger.ps1`. In stable, start no frontend window and pass `--frontend-port <backend port>`. In dev with a stable copy installed, skip `Update-StaleRelayHook` and default the widget off, with a new `-Widget` switch to ask for it. Keep `-NoWidget` working. Verify with tests that run the script's decisions under a fake stable home: no relay reinstall and no widget in dev, no frontend in stable.
- [x] 5.4 Make `Stop-Ledger.ps1` and `widget/Start-Widget.ps1` use the config root's run and ports files. Verify with `test_ledger_common.py` and `test_stop_terminal_host.py` passing, plus a case that stable's run file is read from the stable home.
- [x] 5.5 Make `hooks/ledgerScripts/Install-HistoryBackupTask.ps1` and `widget/Install-WidgetShortcut.ps1` keep the path they are run from, rather than resolving the `current` junction, so the targets follow upgrades. Verify with `test_backup_task_installer.py` and `test_widget_shortcut.py` cases that check a path through a fake `app\current` stays as given.
- [x] 5.6 Update `wiki/contributing/Setup-And-Run.md` with the stable and dev roles, the port ranges, `-Widget`, and why a dev start leaves the relay hook alone. Verify with `python scripts/check_docs.py`.

## 6. Widget: separate dev instance and stable launch

- [x] 6.1 Add `role` to `widget/src/main/config.ts`, read from `ledger-release.json` at the repo root. In stable, set `frontendPort = backendPort`. Verify with Vitest config tests for both roles.
- [x] 6.2 For dev, set the app name and `userData` to `Ledger Widget (dev)` before `requestSingleInstanceLock` (`widget/src/main/index.ts`), so a dev widget runs beside the stable one. Verify with a unit test on the identity chosen per role.
- [x] 6.3 In stable, make the supervisor start only the backend, and make "Open Ledger" open the backend's address with no vite. Verify with `supervisor` Vitest tests: stable starts no frontend process, and dev behaves as before.
- [x] 6.4 Show the dev mark in the widget header and tray tooltip when the role is dev. Verify with renderer and tray tests. `cd widget; npm test; npm run build` must pass.
- [x] 6.5 Update `wiki/contributing/services/Widget.md` with the dev instance and the stable launch. Verify with `python scripts/check_docs.py`.

## 7. Release package build

- [x] 7.1 Add `scripts/build_release.py` (standard library only). It copies the include list from design.md into a staging folder, writes `ledger-release.json` (version, commit, builtAt), and zips it. It fails when `web/dist` or `widget/dist` is missing. Verify with `scripts/tests/test_build_release.py` on a mock repo under pytest's temp folder: the included files are present, tests, `node_modules`, `.venv`, `.ledger`, `.history` and `.env` are absent, the manifest is right, and a missing dist fails. Run `cd api; pytest ../scripts/tests`.
- [x] 7.2 Add `.github/workflows/release-package.yml`. On pull requests, it builds web and widget, runs the script with `pr-<n>-<sha7>`, and uploads the staging folder as an artifact. On `v*` tags, it builds the version from the tag and attaches the zip with `gh release create` or `gh release upload --clobber`, with `contents: write` only on that job. Verify by checking the workflow YAML with `python -c "import yaml…"` from the api venv if PyYAML is present, or by reading it against `docs-check.yml`, and by running the script locally with `--version pr-0-local` after `npm run build` in `web/` and `widget/`.
- [x] 7.3 Add `wiki/contributing/Install-And-Release.md`: how to tag a release, where PR builds are, and how to download one. Link it from `wiki/Home.md` and the CLAUDE.md routing table. Verify with `python scripts/check_docs.py`.

## 8. Installer: install, upgrade, rollback and import

- [x] 8.1 Add `-Release <zip|folder>` to `Install-Ledger.ps1`, and make a run from an extracted package install itself. The steps are: check the manifest, stop stable, extract into `app\<version>`, repair dependencies there, then on success point the `app\current` junction at it. On failure, delete the new folder, leave current in use and restart it. Verify with `test_install_ledger.py` cases under a fake `LEDGER_STABLE_HOME` and a mock package built by `build_release.py`, with dependency repair stubbed: a fresh install, a missing manifest, and a repair failure that keeps the old current.
- [x] 8.2 After an upgrade, keep the previous version and delete older ones. A reinstall of the same version rebuilds in place. Add `-Rollback`, which swaps to the kept version or says there is none and changes nothing. Verify with `test_install_ledger.py` cases for pruning, the same-version reinstall, a rollback, and a rollback with nothing to go back to.
- [x] 8.3 On the first install with an empty data folder, offer to copy `api/.ledger` and `api/.history` from `-ImportDataFrom`, or from a path the user is asked for. It copies, never moves, and never touches a data folder that holds data. Verify with test cases that the source is unchanged, that the copy lands in `<stable home>\data`, and that a second run offers nothing.
- [x] 8.4 Run the extras step from `app\current`, so the shortcut, startup entry and backup task point through the junction and the relay hook uses stable's port. When a stable copy is installed and the installer runs from a checkout with no `-Release`, hand the extras to the stable copy's installer. Verify with test cases for the shortcut target, the backup task path, and the relay port passed in.
- [x] 8.5 Warn before installing when a backend from a checkout holds a port in 8501-8509. Verify with a test that uses a fake backend check.
- [x] 8.6 Update `wiki/contributing/Install-And-Release.md` and `wiki/contributing/Setup-And-Run.md` with the install, upgrade, rollback and import steps, and the migration from running out of the main checkout. Verify with `python scripts/check_docs.py`.

## 9. Integration check

- [x] 9.1 Run every suite CLAUDE.md names and confirm each exits 0: `cd api; pytest`, `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`, `cd widget; npm test; npm run build`, and `python scripts/check_docs.py`.
- [x] 9.2 End-to-end on mock state:
  - Build a package with `build_release.py`.
  - Install it with `LEDGER_STABLE_HOME` under `.scratch/` and `-ImportDataFrom` a mock checkout's `.ledger` and `.history`.
  - Start the stable copy and a dev copy from this worktree.
  - Confirm the stable dashboard loads from the backend port with imported mock data.
  - Confirm the dev copy is on 8510 or above and shows the dev mark.
  - Confirm the real `~/.claude/settings.json` relay hook is untouched (run with the hook install pointed at a mock settings file).
  - Stop both, then remove the `.scratch/` folders.

## Workflow follow-up

- Archive the change after the wiki pages above are updated and `python scripts/check_docs.py` passes.
- After merging, tag `v1.0.0` to publish the first release, then install it as in design.md's Migration Plan.
