# Design

## Context

See proposal.md for why. The current state that shapes the design:

- **State paths are fixed to the code folder.** `ledger.db` and `history.db`
  (`api/app/repositories/db/paths.py`) and the terminal-host folder (`api/app/core/terminal_host.py`)
  are found relative to the source files with no override. Settings, devices and dropped files have
  their own env overrides (`LEDGER_SETTINGS_PATH`, `LEDGER_DEVICES_PATH`, `LEDGER_TRANSFER_DIR`).
- **Run files sit in the repo root.** The scripts keep `.env`, `.ledger-ports.json` and
  `.ledger-run.json` there (`scripts/Ledger-Common.ps1`), and the backend reads the gateway port
  from that `.env` (`remote_system.gateway_port`).
- **Every copy shares one gateway project.** Remote mode runs `docker compose` in `gateway/`
  with no project name, so the project is called `gateway` in every copy. The backend's startup
  runs `compose down` on that project to clean up (`stop_leftovers`), so any copy starting closes
  any other copy's gateway.
- **The page is served by Node.** The frontend is `vite preview`, which proxies `/api` to the
  backend. Remote mode starts it on demand (`remote_system.start_frontend`), and so does the
  widget's supervisor.
- **Off-machine requests need the token on every path.** `SecurityMiddleware` refuses any
  non-local request without the bearer token, pages included. That works today only because the
  page comes from vite, not the backend.
- **The widget finds everything relative to itself.** Its single-instance lock is keyed by the
  Electron app name, and `widget/src/main/config.ts` finds the repo root three folders up from
  `dist/main`.
- **A dev start can take over the relay hook.** `Update-StaleRelayHook` reinstalls the hook
  without asking when no console is attached.

## Goals / Non-Goals

**Goals:**
- One concept, the copy's role, drives every difference between stable and dev. Scripts, backend
  and widget each work it out the same way from the same file.
- A checkout with no stable copy installed behaves exactly as it does today.
- The installer reuses the existing dependency repair (`Invoke-DependencyRepair`) and extra-install
  scripts rather than adding parallel ones.

**Non-Goals:**
- Bundling Python or Node. The target machine has both.
- Code signing, auto-update, or an MSI or EXE installer.
- A command that downloads a PR's build by itself. The user downloads the artifact from the
  run page, or with `gh run download`, and passes it to the installer.
- Sharing data between stable and dev. A dev copy keeps its own `api/.ledger`, and copying data
  into it stays a manual step.
- Running more than one stable copy.

## Decisions

### The role comes from a release manifest file

A copy is stable when `ledger-release.json` sits at its root. The manifest is written only by the
release build and holds `version`, `commit` and `builtAt`. PowerShell (`Get-LedgerRole` in
`Ledger-Common.ps1`), Python (a new `app/core/instance.py`) and the widget (`config.ts`) each read
the same file.

"Is a stable copy installed?" means that `<stable home>\app\current\ledger-release.json` exists. The
stable home is `LEDGER_STABLE_HOME`, defaulting to `%LOCALAPPDATA%\Ledger`. Tests point the variable
at a folder under `.scratch/`.

*Alternatives considered:*
- An env variable set by the launcher. Every launcher (shortcut, backup task, widget supervisor,
  manual run) would have to set it, and one forgotten path would silently run as dev.
- Comparing the script's path with the stable home. That breaks the tests, and breaks if the
  junction is resolved.

### A "config root" holds each copy's run files

Each copy has one config root that holds `.env`, `.ledger-ports.json` and `.ledger-run.json`:

- For a dev copy it is the repo root, as today.
- For the stable copy it is the stable home.

Keeping stable's run files in the stable home means saved ports, the stop record and `.env`
survive upgrades and rollbacks, because they don't live in a version folder. `Ledger-Common.ps1`
works out the config root once, and `remote_system.gateway_port` reads `.env` from the same place.

### One `LEDGER_DATA_DIR` setting, which the role defaults

A new `app/core/data_dir.py` returns the folder that holds the backend's `.ledger` and `.history`
folders. It uses the first of these that applies:

1. `LEDGER_DATA_DIR`, when it is set.
2. `<stable home>\data`, when the copy is stable.
3. The `api/` folder, as today.

Every state path is then built from it: `paths.py`, `settings_store`, `device_store`, `file_drop`
and `terminal_host`. The three existing per-file overrides still win.

The folder keeps the `.ledger` and `.history` names inside it. A data import is then a plain copy
of the two folders, and `backup.log` stays beside `history.db` as `backup_history.py` expects.

Because the stable role sets the default, no launcher has to pass the folder. That covers the
backup task, the widget-started backend and `Start-Ledger.ps1`.

### Port ranges come from the role

`$script:LedgerPortRange` becomes a function of the role and of whether a stable copy is installed.
It gives 8501-8509 for stable, 8510-8599 for dev while a stable copy is installed, and 8501-8599
otherwise.

`Resolve-LedgerPort` ignores a saved port outside the range. That moves an existing checkout off
8501 the first time it starts after a stable install. Explicit and `.env` ports are used as given,
so the user stays in control.

### The gateway project is named per copy

`remote_system._compose` passes `-p <name>`:

- `ledger-stable` for the stable copy.
- `ledger-dev-<first 8 hex of sha1(repo root)>` for a dev copy, so two worktrees don't share one.

`stop_leftovers` only touches its own project. The stable copy also brings down the old `gateway`
project once, so a container from before this change doesn't hold port 8503.

A dev copy's Remote mode stays available on its own gateway port. That is less restrictive than
"only stable runs Remote mode" from the exploration, but it is safe now that the projects are
separate.

### The stable backend serves `web/dist`, and page paths skip the token

When the role is stable and `web/dist/index.html` exists, `main.py` mounts the built page after
all routers. Any GET that matches no API route and no file returns `index.html`, so client-side
routes reload correctly. `/api/*` never falls through to the page: an unknown API path stays a 404.

`SecurityMiddleware` lets GET and HEAD requests outside `/api/` through without the token. They
still go through the loopback-Host check for local requests and through the CSRF rule. This is
what the network-access spec already promises for the page ("servable … without the token"), so
no network-access requirement changes.

In stable, the frontend port equals the backend port:

- `Start-Ledger.ps1` passes `--frontend-port <backend port>` and starts no frontend window.
- Remote mode's `frontend_up()` is then true at once, so `start_frontend` is never called.
- The gateway's `FRONTEND_PORT` equals `BACKEND_PORT`, so `location /` reaches the backend.

*Alternative considered:* shipping `web/node_modules` and keeping `vite preview`. The zip would be
much larger, stable would still run two processes, and vite would be one more thing that can
break. The user chose the backend option.

### The widget's identity and launch depend on the role

`config.ts` adds `role` and, for stable, sets `frontendPort = backendPort`.

- **Separate dev instance.** Before taking the single-instance lock, a dev copy's widget changes
  its app name and `userData` folder to `Ledger Widget (dev)`, so its lock is separate from
  stable's.
- **Stable launch.** In stable the supervisor starts only the backend, and "Open Ledger" opens
  the backend's address.
- **Dev mark.** The window header and tray tooltip show "dev" when the role is dev.

### `/api/meta` reports the copy, and the shell shows it

`/api/meta` gains `instance: {role, version, commit}`, with version and commit `null` for dev.

- **Dev.** The web shell shows a small "dev" pill next to the app name on every page.
- **Stable.** The version appears in the app name's tooltip.

The widget reads the role from its own config rather than from meta, so its mark is right even
while it is offline.

### The installer stays in `Install-Ledger.ps1`

CLAUDE.md limits the root to three scripts, so no new root script is added. The installer gains
three parameters:

- `-Release <zip|folder>` installs that release.
- `-Rollback` switches back to the kept version.
- `-ImportDataFrom <checkout>` names where the first install copies data from.

Run from an extracted package (its own root holds a manifest and isn't the stable home), it
installs itself.

The install steps, in order:

1. Read and check the manifest.
2. Stop the stable copy, using the current version's `Stop-Ledger.ps1` and the run file in the
   stable home.
3. Extract into `app\<version>`. A reinstall of the same version empties that folder first.
4. Run `Invoke-DependencyRepair -RepoRoot app\<version> -Component api,widget`.
5. On a failure, delete the new folder (never the current one), restart the old current version
   and exit 1.
6. Point the `app\current` junction at the new folder, keep the previous version and delete older
   ones.
7. On the first install with an empty data folder, offer the data import.
8. Start the stable copy.
9. Continue to the existing extras questions, run from `app\current`.

The `current` link is a directory junction, which needs no admin rights on Windows. The
shortcut, startup entry and backup task all point through `app\current\…`, so they follow upgrades
and rollbacks without being reinstalled. The venv is created inside each version folder, in its
final place, so its absolute paths stay valid.

When a stable copy is installed and the installer runs from a checkout with no `-Release`, it
hands the extras step to the stable copy's own `Install-Ledger.ps1`. That way the extras always
target stable.

### A dev start leaves stable alone

Three guards in `Start-Ledger.ps1` apply only while a stable copy is installed and the role is dev:

- Skip `Update-StaleRelayHook`.
- Default the widget off, with a new `-Widget` switch to ask for it.
- Use the dev port range.

`-NoWidget` keeps working, so existing command lines don't break.

### The release zip is built by a stdlib script in a CI workflow

`scripts/build_release.py` copies an explicit include list into a staging folder, writes
`ledger-release.json`, and zips the result. It uses only the standard library, like the other
scripts there, and is tested in `scripts/tests/`.

- **Include list:** the built `web/dist`; `widget/dist`; `widget/package*.json`; `widget/assets`;
  `widget/scripts`; the widget's start and shortcut scripts; `widget/workouts` without `mine/`;
  `api/app`, `api/backup_history.py`, `api/requirements.txt` and `api/pyproject.toml`; `hooks/`;
  `gateway/`; `scripts/Ledger-Common.ps1`; the three root scripts; `.env.example`.
- **Never included:** tests, `node_modules`, `.venv`, `.ledger`, `.history`, `.env`, `.git`.

`.github/workflows/release-package.yml` runs on `ubuntu-latest`, because both builds are
TypeScript and vite, and with `ELECTRON_SKIP_BINARY_DOWNLOAD=1`.

- **Pull requests.** It builds the web page and the widget, runs the build script with
  `--version pr-<n>-<sha7>`, and uploads the staging folder with `actions/upload-artifact`. Uploading
  the folder, not the zip, means the download is a single zip the installer takes directly.
- **`v*` tags.** It builds `--version <tag without v>` and attaches the zip with `gh release create`
  or `gh release upload --clobber`. Only this job gets `contents: write`.

## Risks / Trade-offs

- **The junction is swapped while something still runs from the old folder.** For example a
  widget started from an old shortcut, or a backup task mid-run. → The installer stops the stable
  copy and closes the stable widget (`Get-RunningWidget` on the stable widget folder) first. The
  backup task takes seconds, so a rare clash fails one daily run, and the next one catches up.
- **Page paths now skip the token.** → Only GET and HEAD outside `/api/` are let through. The
  served files are static and hold no data, and `/api/*` never falls back to the page. A test
  asserts that an unknown `/api/x` from a non-local client still gets 401.
- **Separate dev data surprises the user**, because a dev dashboard shows little history. → The
  dev mark makes the copy obvious, and `LEDGER_DATA_DIR` lets a dev run point at a copied folder.
- **The relay hook only reaches stable**, so prompts never reach a dev dashboard. → This is
  intended. Testing relay behavior in dev still works by passing `-Yes` to a manual hook reinstall,
  then reinstalling for stable afterwards.
- **PR artifacts expire** (90 days by default) and need a GitHub sign-in to download. →
  Acceptable for test builds; tagged releases don't expire.
- **A checkout's saved 8501 is dropped** after a stable install. → Intended, and the start
  prints the new port in its summary.

## Migration Plan

These steps are for the user, in order:

1. Merge this change, then tag `v1.0.0` (or download a PR build to try it first).
2. Run `Install-Ledger.ps1 -Release <zip> -ImportDataFrom <main checkout>`. Accept the widget
   shortcut, autostart, hooks and backup task. They are updated in place to point at
   `%LOCALAPPDATA%\Ledger\app\current`.
3. Stop the old instance from the main checkout (`Stop-Ledger.ps1`) before the first install. The
   installer warns when a backend from a checkout holds 8501-8509.

Rollback is `Install-Ledger.ps1 -Rollback` to the previous version. To go back to running from a
checkout entirely, run `Install-Ledger.ps1` from the checkout after removing
`%LOCALAPPDATA%\Ledger\app`. The data folder is never deleted by the installer.

## Open Questions

- **Whether `-Release` should also accept a PR number** and call `gh run download` itself. This
  can be added later without changing the specs.
