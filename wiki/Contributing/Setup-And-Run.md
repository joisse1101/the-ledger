# Setup and run

This page explains how to install, start and stop the Ledger, how its ports are chosen, and how to schedule the history backup. Two scripts at the repo root do the work. Remote mode is defined in the [Glossary](../Glossary.md#remote-mode).

```powershell
.\Install-Ledger.ps1   # once, optional: the extras (widget shortcut, chime hooks, toast hooks, relay hook, lineage hook, backup task)
.\Start-Ledger.ps1     # every time: checks, repairs, starts and verifies
```

## Install a release

`Install-Ledger.ps1 -Release <zip|folder>` installs a release package as the stable copy, in `%LOCALAPPDATA%\Ledger` (or `LEDGER_STABLE_HOME`). It keeps the previous version, `-Rollback` switches back to it, and `-ImportDataFrom <checkout>` copies a checkout's history and settings on the first install. Running the installer from an extracted package installs that package. [Install and release](Install-And-Release.md#install-the-stable-copy) has the steps, the failure behavior and the move from running out of a checkout.

## Install the extras

`Install-Ledger.ps1` shows one checklist of every extra, with what is already installed ticked. Move with the arrow keys, tick with space, apply with enter, cancel with escape. The highlighted row says what the extra does, what it changes on the machine and what leaving it out means. Ticking a missing extra installs it, leaving an installed one ticked reinstalls it, and unticking an installed one removes it after one confirmation. Installing or reinstalling the widget shortcut or the startup entry also installs the widget's packages up front. [Install and release](Install-And-Release.md#the-extras-checklist) has the details.

Running it again updates what is installed in place and duplicates nothing. When a stable copy is installed, a run from a checkout hands the extras to the stable copy's installer (`app\current\Install-Ledger.ps1`), so the shortcut, the startup entry, the backup task, the relay hook and the lineage hook target the stable copy. The lineage hook records its links in the stable copy's history folder. They point through the `app\current` junction, so an upgrade or rollback needs no reinstall. See [Hooks](../Services/Hooks.md) and [Widget](../Services/Widget.md) for the extras themselves.

Each extra has its own switch, and each takes `ask`, `yes`, `no` or `remove`:

- `-Shortcut`
- `-Autostart`
- `-ChimeHooks`
- `-ToastHooks`
- `-RelayHook`
- `-LineageHook`
- `-BackupTask`

`no` leaves the extra alone and `remove` removes it without asking. The checklist shows only while at least one extra is at `ask` and a console exists. `-Yes` answers yes to the rest and never removes anything. With no console, an extra at `ask` is left alone. When the package is the version already installed, the installer first asks whether to change the extras only (the default) or rebuild; `-ExtrasOnly` answers that.

## Stable and dev copies

A copy of the app is either the stable copy or a dev copy. The role comes from one file:

- A folder with `ledger-release.json` at its root is the **stable** copy (the installed release).
- Any other folder, such as a checkout or a worktree, is a **dev** copy.

The **stable home** is `LEDGER_STABLE_HOME`, or `%LOCALAPPDATA%\Ledger` when that is unset. A stable copy counts as **installed** when `<stable home>\app\current\ledger-release.json` exists. `scripts\Ledger-Common.ps1` has the helpers (`Get-LedgerRole`, `Get-LedgerStableHome`, `Test-LedgerStableInstalled`, `Get-LedgerConfigRoot`), and `api/app/core/instance.py` applies the same rules in Python.

Each copy has a **config root** that holds `.env`, `.ledger-ports.json` and `.ledger-run.json`. For a dev copy it is the repo root. For the stable copy it is the stable home, so saved ports, the stop record and `.env` survive an upgrade or rollback. `Start-Ledger.ps1`, `Stop-Ledger.ps1` and `widget\Start-Widget.ps1` all read and write them there.

While a stable copy is installed, a dev start stays out of its way:

- It picks ports from 8510-8599 (see [Ports](#ports)).
- It does not check or reinstall the relay hook. The hook points at one backend port and belongs to the stable copy, so a dev start would otherwise move it onto the dev backend.
- It starts no widget. `-Widget` asks for this copy's own widget, and `-NoWidget` still skips it (and wins over `-Widget`).

In the stable copy the backend serves the built page, so `Start-Ledger.ps1` opens no frontend window. The frontend port is the backend port, and the backend is started with `--frontend-port <backend port>`.

## What the start script checks

`Start-Ledger.ps1` needs [Python](https://www.python.org/downloads/) and [Node.js](https://nodejs.org/en/download), and Docker with `-Remote`. When one is missing it names it, prints the download page and starts nothing.

It then creates or repairs the backend's venv, the frontend and widget packages and the Electron binary. It checks each against `requirements*.txt` or `package-lock.json` (a hash recorded inside the folder it describes), so an empty or stale folder is rebuilt instead of failing later.

## Set up by hand

If you would rather not use the scripts, the same steps by hand, inside `api/`:

```powershell
cd api
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

The venv lives at `api/.venv`. Activate it, or invoke `api\.venv\Scripts\python.exe` / `api\.venv\Scripts\pytest.exe` directly, rather than recreating it by hand once it exists.

## Frontend

The frontend needs Node.js in addition to the Python setup above. It is built once (`npm run build`) and then served by `vite preview`. That serves only the already-built `web/dist` and does not rebuild on save.

`npm run dev` (hot-reloading, proxies `/api` to the backend) is available instead while actively working on the frontend, but is not what is used for normal local use.

## Optional tools for the Projects page

The Projects page's Source, Issues and PRs columns need `git` and, for the counts, the [GitHub CLI](https://cli.github.com/) (`gh`) signed in on the machine running the backend (`gh auth login`).

`gh` is optional. Without it, or while signed out or offline, the counts show `--` and nothing else changes.

## Run the two processes

**Two processes, two ports, every time.** The API only ever serves `/api/*`; the frontend is always its own separate process.

```powershell
# Terminal 1, in api/: the API (defaults to http://localhost:8501)
cd api
python -m app

# Terminal 2, in web/: build once, then serve the built frontend (defaults to http://localhost:8502)
cd web
npm ci
npm run build
npm run preview
```

Open the frontend's URL (http://localhost:8502 by default), not the API's. The API has no page to show you.

## Start everything at once

The root `Start-Ledger.ps1` runs the two processes above (one process in the stable copy) after the prerequisite and dependency checks. Each runs in its own window, so their logs and Ctrl+C stay independent. It then starts the desktop widget once the backend answers `/api/meta`.

It then checks each piece, prints a summary with the addresses, and exits non-zero if the backend, frontend or widget is not up. `-StartupTimeoutSeconds` (default 180) is how long it waits.

Two things are left alone. A backend already answering on the chosen port is reused, and a widget that is already running is left alone.

`Stop-Ledger.ps1` stops exactly what the start launched. The backend, frontend and widget PIDs are recorded to the root `.ledger-run.json` in the config root (gitignored in a checkout). A reused backend or already-running widget has no recorded PID, so it is left running. It also stops the terminal session host (below) and any gateway container, however they were started.

The gateway is not part of the default start. It comes up through **Remote mode** (the switch in the Ledger or the widget; see [Gateway](../Services/Gateway.md)), or with `-Remote` here:

```powershell
.\Start-Ledger.ps1              # build mode (default) — matches normal local use
.\Start-Ledger.ps1 -Mode dev    # backend + frontend as hot-reloading dev servers instead
.\Start-Ledger.ps1 -NoWidget    # backend + frontend only
.\Start-Ledger.ps1 -Widget      # dev copy beside an installed stable copy: also start this copy's widget
.\Start-Ledger.ps1 -Remote      # also turn Remote mode on: Docker, the gateway, then the sign-in QR
.\Stop-Ledger.ps1               # stop what the start launched, and the gateway
```

`-NoGateway` is still accepted but does nothing.

### Build and dev mode

`-Mode` changes how both the backend and frontend windows start:

- `build` runs `npm run build` + `npm run preview` and starts the backend without `--reload`.
- `dev` runs `npm run dev` and starts the backend with `python -m app --reload`.

With `--reload`, uvicorn restarts the process on any saved change under `api/`.

### How `--reload` works

`python -m app --reload` is also usable directly, outside `Start-Ledger.ps1`. It only works because uvicorn is given `"app.main:app"` as an import string rather than the already-constructed `app` object. That lets it re-import the module fresh in a new subprocess on every change.

For the same reason, the backend's startup banner in the terminal is printed only for the very first start of a `--reload` session. The freshly re-imported module never runs `main()` again.

## The terminal session host

Browser terminals run `claude` inside a separate process, the session host (`python -m app.terminal_host`, code in `api/app/terminal_host/`). It is separate so a backend restart, or `--reload` in dev mode, doesn't kill running sessions.

Nothing starts it ahead of time. The backend starts it, detached and with no console window, when the first terminal request arrives and no host is running. The host binds a free port on `127.0.0.1` only and writes `api/.ledger/terminal-host.json` with its `{port, secret, pid}`. The backend reads that file to find the host and sends the secret on every connection, so a restarted backend reconnects to the same host and its sessions. A file whose pid is dead is replaced by a fresh start.

The host's output goes to `api/.ledger/terminal-host.log` (in the data folder's `.ledger` folder on an installed copy), because a crash while starting, such as a missing Python package, happens before the host sets up any logging. The backend writes a line with the start time before each start, so runs can be told apart. The file is bounded: when a start finds it over 1 MiB, it is renamed to `terminal-host.log.1`, replacing any older copy, so at most two files of recent output stay. If the host does not come up in 15 seconds, the browser gets a 503 whose message names this file, and the backend logs its last 4 KiB at error level. The data import of the installer leaves both log files behind.

The host keeps up to four running sessions and exits ten minutes after its last session is gone (an ended session is kept ten minutes first, so its output can still be read). Each session's hook settings live in `api/.ledger/terminals/<id>.settings.json` and are deleted with the session. `Stop-Ledger.ps1` asks the host to shut down over its control connection, so each browser-started `claude` session exits with its own `/exit` and closes like any other session. A host that can't be reached, or still runs after 20 seconds, is killed from the pid in `terminal-host.json` with every `claude` process under it. To stop only the host by hand, end its process tree (`taskkill /T /F /PID <pid>`) and delete the file.

The host runs detached with no console, so its log lines go to `terminal-host.jsonl` in the same `logs` folder as the backend's `backend.jsonl`, never into the backend's file. A start or end request from the backend carries the request ID, so the host's line for it has the same `trace_id`. The host also logs its idle exit, its shutdown request, a failed write or resize and a session that had to be killed as named events there, listed in the [Terminals catalog](../Backend/Logging.md#terminals). See [Backend: logging](../Backend/Logging.md#terminal-host).

## Ports

**Ports are chosen once and stay the same.** For each of the backend, frontend and gateway, the first of these that applies wins:

1. An explicit `-BackendPort`/`-FrontendPort`/`-GatewayPort`.
2. A value in the config root's `.env`.
3. The port saved by an earlier run (`.ledger-ports.json` in the config root, gitignored). A saved port outside the copy's range is ignored.
4. The first free port in the copy's range, which is then saved.

The range depends on the role. The stable copy uses 8501-8509. A dev copy uses 8510-8599 while a stable copy is installed, and 8501-8599 otherwise. An explicit port or a `.env` value is used as given, even outside the range. A checkout that saved 8501 before stable was installed moves to a port from 8510 up the next time it starts.

The widget and the install scripts read the same saved ports.

A saved port that something else now holds is replaced by a free one. The exception is a saved backend port held by this app's own backend, which is reused.

When the relay hook is installed for a different backend port than the one chosen, the start says so and offers to reinstall it. It asks first with a console, and reinstalls and says so with none or with `-Yes`.

### Set ports in `.env`

**One place to see every port at a glance:** copy root `.env.example` to `.env` (gitignored) and edit `BACKEND_PORT`/`FRONTEND_PORT`/`GATEWAY_PORT` there. `Start-Gateway.ps1` and `gateway/docker-compose.yml` read it directly. It is the source of truth for what port Nginx proxies `/api/*` and `/` to inside the container.

The backend and frontend themselves are still separate local processes that don't read this file. If you change `BACKEND_PORT`/`FRONTEND_PORT` away from the defaults (8501/8502), also pass these so they run on the ports the gateway expects, or the gateway will fail to reach them:

- `python -m app --port <BACKEND_PORT>`
- `npm run preview -- --port <FRONTEND_PORT>`

A custom `BACKEND_PORT` also needs to be set in the frontend process's own environment (e.g. `BACKEND_PORT=<port> npm run preview -- --port <FRONTEND_PORT>`). The `/api` proxy in `web/vite.config.ts` (used for direct, non-gateway access) reads it from `process.env.BACKEND_PORT` (default `8501`). That is separate from the port the gateway's Nginx is told to target.

## Keep session history past Claude Code's retention window

`api/backup_history.py` (see [Data layer](../Backend/Data-Layer.md)) needs to actually run on a schedule to be useful. The app itself never triggers it.

`Install-Ledger.ps1` offers to register the daily Windows Task Scheduler entry for it (`Start-Ledger.ps1` no longer installs it). The script it calls, `hooks\ledgerScripts\Install-HistoryBackupTask.ps1`, can also be run directly, and registers or updates that same entry:

- Program: `api\.venv\Scripts\pythonw.exe backup_history.py`. `pythonw.exe` is Python without a console, so no window flashes when the task runs. If it is missing from the venv, the script warns and uses `python.exe`.
- "Start in": `api\`.
- Runs as the logged-in user with no elevation, daily.

Re-running it updates the existing task in place rather than duplicating it. The paired `Uninstall-HistoryBackupTask.ps1` alongside it removes the task again:

```powershell
cd hooks\ledgerScripts
.\Install-HistoryBackupTask.ps1              # daily at 14:00 by default
.\Install-HistoryBackupTask.ps1 -Time 23:30  # or pick a different trigger time
.\Uninstall-HistoryBackupTask.ps1            # remove it
```

Removing it is also one flag on the root stop script: `.\Stop-Ledger.ps1 -UninstallBackupTask`.

### Set the task up by hand

If you would rather set the task up (or tear it down) by hand than run a script, the two scripts themselves are the reference. They are the definitive list of exactly which fields to set (program, arguments, working directory, trigger, logon type, run level). Reading them and replicating those same fields in Task Scheduler's UI produces the same task.

### Check that it works

Trigger it manually once after creating it, with `Start-ScheduledTask -TaskName 'Ledger History Backup'` or by right-clicking the task in Task Scheduler → Run. Then confirm it worked either way:

- Inspect `api/.history/history.db`'s row count or contents before and after. Use the `sqlite3` CLI, e.g. `sqlite3 api/.history/history.db "SELECT COUNT(*) FROM transcripts"`, or Python's builtin `sqlite3` module if that CLI isn't installed.
- Check `Get-ScheduledTaskInfo -TaskName 'Ledger History Backup'`'s `LastTaskResult` (`0` = success).
- Read `api/.history/backup.log`. Because the task has no console, each run appends `Ledger: Backing up history...`, then `Ledger: Backup succeeded: N transcript row(s)` or `Ledger: Backup failed: <why>`.

A machine that registered the task before this change keeps running `python.exe` until you re-run `Install-Ledger.ps1` and accept the backup task, which updates the task in place.

### Why daily

Daily is deliberately decoupled from whether the backend is even running. This project isn't meant to run as an always-on daemon, so a trigger tied to the app's own uptime could miss the backup for weeks.
