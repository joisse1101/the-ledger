# Widget

This page explains how the desktop widget in `widget/` is built: its window, how it starts, what it controls and how each feature works. Read it before changing the widget.

> Requirements live in `openspec/specs/desktop-widget/spec.md`. This page describes how the code meets them, not what it must do.

## What the widget is

`widget/` is a small Electron app (a desktop app built on web technology). Its window is frameless and always on top. It lists the live Claude Code sessions with each one's context size, so the Ledger is useful without opening it. A live session is defined in the [Glossary](../../Glossary.md#live-session).

It only reads sessions, apart from three switches, the Done and Snooze buttons of a due reminder, and a joke window that does nothing. It is Windows-only, like `hooks/`. It has its own `package.json` and imports nothing from `web/`. It is the only part of the repo that is not a service, a hook or a skill.

### What it writes

- The Remote mode switch, through the backend.
- The per-row auto-approve button, through the backend.
- The AFK switch in the More menu, a local file write described under [AFK switch](#afk-switch).
- Done and Snooze on a due reminder, through the backend; see [Due reminders](#due-reminders).

## How it works

Loopback means the machine's own address, `127.0.0.1`. IPC means messages between Electron's two processes. The preload is a small script that gives the renderer a narrow, safe set of functions.

```text
Electron main process                      renderer (sandboxed)
  poller --GET /api/live--> backend          plain TS + HTML + CSS
  supervisor (hidden backend/frontend)       rows, pending tint, offline state
  tray, window, saved bounds   --IPC-->      window.widget (narrow preload API)
```

### Polling

The main process polls `GET /api/live` on `127.0.0.1:<backend port>` every 2 s. The code is in `widget/src/main/poller.ts` and `api.ts`. The timeout is 3 s.

Any failure becomes the offline state and clears the rows. Failures are: refused, timeout, non-200, malformed body. Stale data is therefore never shown.

Loopback needs no token, and the widget stores none. The widget exposes no port of its own.

### The renderer never calls the API

The backend has no CORS middleware. The renderer runs with `contextIsolation`, `sandbox`, no `nodeIntegration` and a strict CSP.

It gets state and sends clicks through the preload bridge, `widget/src/preload/index.ts`. The channel names live in `widget/src/shared/ipc.ts`. The sandboxed preload cannot import them, so a test keeps both in step.

### What a row shows

#### Context text

A row shows `context.label` verbatim, for example `394k ▲ +2.1k ▁▂▃▅`. That string is built by `formatting.format_context` for the Live table and the toast. A row shows `--` when `context` is null. The widget has no token formatter of its own.

#### Pending tint

A row gets the `pending` class (warm background) when `pending_decision` is set. There is no badge text. The prompt itself is never read or shown. No individual prompt can be approved here; answer in the terminal or the Ledger.

#### Compact dot

The first thing inside `.row-open` is a `compact-dot`. It is coloured by `compact.state`: green `ok`, amber `should`, red `needs`. It is drawn hollow while `status` is `your-turn` or `handed-over`. A session with no grade gets an invisible placeholder, so names stay aligned. It stays fully opaque (see Status tint).

#### Status tint

A row's tint follows the typed `status` the API computes (see [Live sessions and prompts](../backend/Live-Sessions-And-Prompts.md#session-status)); the widget never reads the registry's raw word. A pending decision or `needs-you` always wins. The rest follow this list:

- `needs-you` gets the `pending` class (warm background) and a clock icon.
- A `quiet_minutes` value gets the `quiet` class (amber background with an inset bar), a warning icon and the words "Quiet 32 min". Quiet is a hint, never red.
- `your-turn` and `handed-over` get the `done` class (green background) and a speech-bubble icon.
- `working-in-background` keeps the default look and gets the layered icon. It is not the "bg" pill, which marks a window-less session kind.
- `working` and `ended` keep the default look. A row with no status (a registry word the Ledger does not list) is untinted with no icon and shows no raw text; there is no unknown row.
- No status is tinted red. Each icon span carries the status word as its hover text and accessible name.

The rule is `rowTint` in `widget/src/renderer/view.ts`. The tint colours are mixed with `--bg-alpha`, so they follow the opacity setting like the window background. Text and the compact dot stay opaque.

#### Branch

`/api/live` items carry `git_branch`. It is looked up from `ledger.db` in `LiveSnapshot`. It is empty when unknown.

#### Background pill

When a session's `kind` is `bg`, a small outlined "bg" pill follows the branch inside `.name`. Its hover text is "Background session, no window". Any other kind, including one the widget does not know, shows no pill. The pill takes the row's text colour at reduced opacity inside the pending, done and quiet tints, as the branch does, so it stays readable on a tinted row at any transparency. The rule is in `renderRow` in `widget/src/renderer/view.ts`.

#### Which sessions are listed

The widget lists the same sessions as the Live list, because both read `GET /api/live`: running sessions only, one row per session ID, and no spare workers. The backend does that filtering (see [Live sessions and prompts](../backend/Live-Sessions-And-Prompts.md)), so a session that ends leaves the widget within a poll or two.

### What a row does

#### Auto-approve button

Each row gets a small "Auto" button at its right end once `/api/meta.relay_hook_seen` is true. The widget reads that value right after each `/api/live` poll. Anything unreadable counts as not seen. The button is outlined when off and filled when on.

A row is a `div.row` holding two sibling buttons: `.row-open` (the repo window) and `.auto-approve`. They are siblings because a button cannot nest in a button. Pressing `.auto-approve` never opens the repo.

It calls `POST /api/sessions/{id}/auto-approve` through the `setAutoApprove` bridge method. The state follows the next poll. A refusal shows a brief note.

#### Row click

A click calls `POST /api/sessions/{id}/open-repo`, the toast-click action. A 404 shows a brief "Session ended" note and refreshes the list.

### Due reminders

A reminder is a note by you with a reminder time (see the backend's notes routes in [Backend API routes](../backend/API-Routes.md)). When one is due, the widget shows one line for it and raises one Windows notification. Both come from this PC's backend only: the widget reads `GET /api/notes/due` over loopback, and Done and Snooze are `POST /api/notes/{id}/done` and `POST /api/notes/{id}/snooze` with `{until: "hour" | "tomorrow"}`, which are local-only writes. No token is stored.

#### Poll

A second poller in `widget/src/main/index.ts` reads the due list every 30 s (`REMINDERS_POLL_MS`), apart from the 2 s live poll, because a reminder is a minutes-scale event. `fetchDueReminders` in `api.ts` returns null when the backend does not answer. Null clears the lines on the page (stale data is never shown) but leaves the notifications alone, so a backend blip never closes or repeats one. After Done or Snooze the poller refreshes at once, so the line and the notification clear together and the Timeline's Due today card goes, because the backend has cleared it.

#### The line

The page has a `#reminders` area between the header and the session list. Each reminder is one amber line: "Due today" (or "Overdue" when it was due on an earlier day), the note text, **Done** and **Snooze**. Snooze swaps itself for two choices, "1 hour" and "Tomorrow 08:00". The code is `renderReminders` in `widget/src/renderer/view.ts`. The area is empty and hidden when nothing is due, and hidden while collapsed. The window height includes it.

#### The notification

`ReminderNotifier` (`widget/src/main/reminders.ts`) raises one notification per due note, titled "Reminder · The Ledger", with two buttons: Done and Snooze 1 hour. It remembers the ids it has notified in memory only: a still-due note never notifies twice, and a widget restart may notify again. When a note leaves the due list the notification is closed and the id forgotten, so a snoozed note that falls due again notifies again. Clicking the notification brings the widget forward, where both Snooze choices live.

The notification is made through an injected factory, so tests stub Electron's `Notification`. The buttons use Electron's `actions` option and the `action` event (`actionIndex`). Whether Windows renders them for every kind of build was not checked on a real screen; see the spike note in the change's design.

## Starting it

### The start script

`widget/Start-Widget.ps1` uses the ports `Start-Ledger.ps1` chose and saved. The backend's port follows the same rules: parameter, root `.env`, saved port, first free one in 8501-8599. The frontend's port comes from parameter, `.env`, saved port, else 8502. The frontend port is never scanned, because this script does not start the frontend.

Before launching, it checks the backend's venv, the widget's packages and the Electron binary against their requirements and lock files. It installs whatever is missing or stale. An empty `node_modules` or a missing `electron.exe` is repaired, not trusted because the folder exists. It stops with an error if that fails. It rebuilds when the sources are newer than `dist/`, then launches Electron.

`Start-Widget.vbs` runs it with no console window. That is why the checks live here rather than only in `Start-Ledger.ps1`.

```powershell
.\widget\Start-Widget.ps1                           # widget + the backend it needs
.\Install-Ledger.ps1                                # offers the shortcut and the sign-in autostart
.\widget\Install-WidgetShortcut.ps1 -Desktop        # "Ledger Widget" on the desktop (what the installer calls)
.\widget\Install-WidgetShortcut.ps1 -Startup        # also start at sign-in (Startup folder)
.\widget\Uninstall-WidgetShortcut.ps1 [-Startup]    # remove both, or only autostart
```

### Installing

`Install-Ledger.ps1` is the setup route. It asks about the shortcut and, separately, the sign-in autostart. Accepting the shortcut installs the widget's packages first. That way the first launch from the shortcut, which shows no window while it prepares, is not a long silent `npm ci`.

Both shortcut scripts also take `-DesktopPath` and `-StartupPath` to work in other folders. The tests use throwaway folders for these.

### Start-Ledger and Stop-Ledger

`Start-Ledger.ps1` launches the widget too, once the backend answers. `-NoWidget` skips it. It records the widget's PID only when it launched the widget. `Stop-Ledger.ps1` therefore closes that widget and leaves one that was already running.

### The Startup-folder shortcut

It needs no elevation. It shows in Windows' Startup apps list. Removing it leaves the desktop shortcut working.

## Process ownership

The widget's main process starts the backend, in `widget/src/main/supervisor.ts`. The script does not start it. A cold start and the tray's "Start backend" therefore share one code path.

### Backend

If `/api/meta` answers, the backend is adopted and never stopped by the widget. Otherwise the widget spawns `api\.venv\Scripts\python.exe -m app --port <p> --frontend-port <f>`. It is spawned hidden, with `api/` as its working directory.

### Stable and dev copies

The widget works out its copy's role in `widget/src/main/config.ts`. A copy is stable when `ledger-release.json` sits at the repo root, and dev otherwise. Only the release build writes that file. In a stable copy the backend serves the page, so `frontendPort` equals `backendPort`.

A dev widget changes its app name and its `userData` folder to `Ledger Widget (dev)` before it takes the single-instance lock. That is `widgetIdentity` in `widget/src/main/identity.ts`, a pure function that returns nothing for stable. A dev widget therefore runs beside the stable one, each with its own saved position, and neither brings the other forward.

A dev widget shows a small "dev" mark in the header (`#dev-mark`) and ends its tray tooltip with "(dev)". The renderer asks the main process for the role over the `getRole` channel, so the mark is right while the backend is offline. A stable widget shows neither.

The stable copy is put on the machine by the installer. See [Install and release](../Install-And-Release.md#install-the-stable-copy) for how it is installed, upgraded and rolled back, and why the widget shortcut points through `app\current`.

### Open Ledger

It is in the tray and in the More menu as "Open the Ledger". In a stable copy it starts only the backend, if the backend is not up, waits for it to answer and opens the backend's address. It starts no frontend and runs no build. The rest of this section is the dev copy.

It starts the frontend only if the frontend is not already up. It runs `npm run build` first if `web/dist` is missing or older than `web/src`, `web/index.html` or `web/package.json`. It then runs `npm run preview -- --port <f>` hidden. Then it opens the browser. The widget never starts Docker or the gateway itself.

### Quit

Quit is in the tray. It first turns Remote mode off if the widget started the backend, because otherwise the gateway container would outlive it. It then tree-kills (`taskkill /T /F`) only the processes the widget started.

If the widget is killed instead of quit, its backend can be orphaned. The next launch finds it running and adopts it.

## Remote mode

Remote mode lets other devices on your network use the dashboard; see the [Glossary](../../Glossary.md#remote-mode).

### The toggle

The header has a Remote mode toggle. The widget only asks: it calls `POST /api/remote-mode`. It reads `remote_mode` from `/api/meta` on its poll. Docker, the frontend and the gateway are the backend's job; see [Live sessions and prompts](../backend/Live-Sessions-And-Prompts.md).

### The tooltip

While Remote mode starts, and when it fails, the Remote button's tooltip shows the step or reason. At `ready`, hovering the Remote button shows a small separate window.

That window is in `widget/src/main/tooltipWindow.ts`. It is frameless, unfocusable, mouse-transparent and sandboxed, with a strict CSP. It shows the sign-in QR, the `https://` address and the time left. The QR is fetched only while hovering and held in memory only. The token is never shown or stored.

`remoteTooltip.ts` holds the message text and placement logic. When a start the widget watched finishes, the tooltip also pops up by itself for a few seconds.

## AFK switch

AFK means away from keyboard. The More menu has an "AFK" item that is a switch for the session chimes (see [Hooks](Hooks.md)).

### What it looks like and does

It is a menu item with the fixed label "AFK" and a dot. The dot is green when on and grey when off. On makes the chime hook play even while you are using the PC, until the AFK duration runs out. The header shows it too, with the menu closed: while AFK is on the break countdown looks dimmed.

### How it switches

It is the widget's first local write. It does not use the backend to switch. The widget writes or deletes one file, `%USERPROFILE%\.claude\hooks\chimeScripts\state\afk.flag`. The file holds the expiry as one `Z`-suffixed UTC time. The hook treats a missing, unreadable or past-due file as no flag.

### Module

`widget/src/main/afk.ts` is the file side. It does four things:

- It reads the flag: off, or on with minutes left.
- It writes the flag from a duration.
- It clears the flag.
- It says whether `Play-ClaudeChime.ps1` is installed.

Each function takes the chime folder as an argument, so tests use throwaway folders. `chimeFolder()` is the one place the widget names the real folder.

### State

Each poll reads the flag beside `/api/live`. It pushes the flag on its own channel, `afkState`, to the menu window. The item therefore follows the file. It shows off within one poll (2 s) of expiry. It works with the backend down.

The item is hidden unless the script is installed, and the menu is then one item shorter.

### Switching on

It uses the `setAfk` bridge channel, like `setAutoApprove`. It reads `widget.afk_minutes` from `GET /api/settings`: 1 to 240, 30 until set. It writes now plus that. If the backend does not answer, it uses the last value read, or 30 if there is none. An AFK already on keeps the time it was given.

A failed write shows "Couldn't change AFK" for 3 seconds in a one-line status row at the bottom of the menu. The widget's own note bar would be hidden under the menu.

### Hover text

It says what a click does. While on, it also says the minutes left.

## More menu

The header's More button (a row of dots) opens a small window under the widget. It holds, in order, AFK, Opacity, Open the Ledger and "...I'm WORKING", then a read-only [version line](#version-line). The code is `widget/src/main/menuWindow.ts`, `menuController.ts` and the page `widget/src/renderer/menu.html`, built by `menuApp.ts`.

### Why a window

The widget's height follows its content, so a dropdown drawn inside it would be clipped or would force a resize. A native menu cannot be hovered to show the projects list. So the menu is its own window: frameless, opaque, always on top, with no taskbar entry. Like the break window it takes clicks but is shown with `showInactive`. It is created on first use and hidden between uses, with the same sandbox, CSP and navigation guards as the other pages.

### Who owns what

The main process owns whether the menu is open. The widget only sends `toggleMenu` when More is pressed, and main pushes `menuState` back, so More shows `aria-expanded` and a pressed look. `MenuController` is pure, with the window and focus checks injected.

The menu closes on a second press of More, when the widget collapses or is hidden from the tray, after Open the Ledger or "...I'm WORKING" is chosen, and when focus leaves both windows. On a blur of either window, main waits one tick and closes unless one of the two is focused. Clicking More focuses the widget, so that check keeps the menu from closing and reopening.

### Placement and height

`placeTooltip` puts the menu under the widget. It follows the widget's `move` and `resize` events. A resize caused by the content emits no event, so the `setContentHeight` handler places the menu itself. The menu never resizes or moves the widget.

The page reports its own height over `menuHeight`, so the window is as tall as the items showing: three without the AFK item, plus the status row only while it has text, plus the version line below. Before the first report the window is sized for the most it can hold (`INITIAL_HEIGHT`: four items and the version line). Opening the menu also hides a shown Remote tooltip.

### Version line

The menu ends with a thin rule (`role="separator"`) and one muted, read-only line (`role="none"`) under the status row. It says which copy this is: a dot, the kind ("Installed" or "Checkout") and the version in the monospace font. The words carry the state and the dot only repeats it: filled green for an installed copy, an empty ring for a checkout (green also when the release file could not be read). The line is not an action: it has no tabindex and no click handler. Long text is cut with an ellipsis. The page reports its height again each time the line's text changes, and the row has a fixed height, so the window does not grow when the backend answers.

| Copy | Kind | Version | Hover text |
| --- | --- | --- | --- |
| Installed, version known | Installed | `v1.0.0` | "Installed copy, v1.0.0, commit 4491750" |
| Checkout | Checkout | not versioned | "Source checkout, not the installed release" |
| Installed, release file unreadable | Installed | unknown | "Installed copy, its release file could not be read" |
| Installed, backend not answered yet | Installed | unknown | "Installed copy, version not read yet" |

The version gets a "v" only when it starts with a digit (a PR build such as `pr-98-425056d` has none), and the commit is cut to 7 characters, as on the web Settings page. The widget imports nothing from `web/`, so `widget/src/renderer/instanceLine.ts` holds its own small copy of that rule.

The page cannot ask the backend itself (its CSP is `default-src 'none'`), so main supplies the data. `fetchInstance()` in `api.ts` reads `instance` from `/api/meta` and keeps the last good answer for `lastInstance()`. When the menu opens, `pushMenuInstance` (`menuInstance.ts`) pushes the cached value on the `menuInstance` channel at once, then pushes again after the fetch finishes; a failed fetch leaves the cached value showing. The kind comes from the widget's own `config.role` (whether `ledger-release.json` is present), never from the backend, so a checkout reads "Checkout" and "not versioned" even with the backend down, and an installed copy then reads "unknown". `menuWindow.ts` keeps the last push and replays it on `did-finish-load`, so the first open does not lose it.

### Opacity

The Opacity item has a minus, the value and a plus. The page does not keep its own copy. A press sends `stepOpacity` with -1 or 1, and main steps a whole percentage by 10, between 10 and 100 (`stepOpacity` in `widget/src/main/state.ts`, which first rounds to the nearest 10). It saves the value as before, then pushes it to the widget, which sets `--bg-alpha`, and to the menu, which draws the percentage. Doing it in main avoids two pages racing and avoids float drift. The menu itself stays opaque.

## Mock usage window

Choosing "...I'm WORKING" opens a joke window styled like a settings screen: a title bar with a close button, a sidebar with joke subtitles, and three sliders ("Current session", "Elbow grease" and "Heavy lifting"). It is invented. It makes no request and reads nothing from the backend. "For entertainment purposes only" shows at its bottom right.

The code is `widget/src/main/usageWindow.ts` and the page `widget/src/renderer/usage.html`, with `usageApp.ts` and the pure helpers in `usageView.ts`. It is 860 by 680, frameless and not resizable. Unlike the other windows it is an ordinary one: not always on top, with a taskbar entry, shown with `show()` and focused. Only one exists, and a second open brings it forward.

A bar is blue below 70, amber from 70 and red from 90 (`barLevel`). Its handle matches the bar's height and colour. The reset time is the opening time plus two hours (`resetLabel`). "Reset for free" never resets anything: it only picks another message from 15 (`pickQuip`). Its preload has one call, `close`.

The title bar drags the window through `-webkit-app-region`. After each move, `keepTitleBarReachable` (`usageBounds.ts`) nudges the window back if its title bar would be out of reach. Main destroys it, with the menu window, before quitting.

## Projects tooltip

Hovering Open the Ledger in the More menu shows the same kind of window beside the menu. It lists the **GitHub** projects with name, source, open issues and open pull requests.

### Where the data comes from

A count that could not be read shows as `--`. It is the Projects page's data, not a second lookup.

The widget reads `GET /api/projects/repos` (see [Backend API routes](../backend/API-Routes.md)). It also reads the `widget.max_projects` setting from `GET /api/settings`. Both reads go over loopback, which counts as a local request, so no token is needed.

The setting is edited on the dashboard's Settings page: 1 to 10, 5 until set. The widget has no settings UI. It falls back to 5 if it cannot read the setting.

### It never waits on `gh`

`ProjectsTooltip` (`widget/src/main/projectsTooltip.ts`) keeps the last read. The widget reads at startup, every 60 s and on each hover. A hover that lands during a read joins it, because `startPoller` never overlaps.

A hover therefore shows the last rows at once. Rows that arrive while it is open replace them in place. The read has its own 30 s timeout, since a cold backend runs `git` and `gh` for every project. A failed read keeps the last rows.

Before the first read, it says "Loading projects...". If none ever succeeded, it says "Could not load the projects".

The widget never calls `/api/refresh`, so it can be as stale as the backend's cache (5 minutes). The Projects page's refresh button drops that cache.

### Which rows

`projectsView` (`widget/src/main/projects.ts`, pure) keeps `host === 'GitHub'`. It orders by open issues plus pull requests. Projects whose counts could not be read go last. Ties keep the backend's order. It names each from the path's last segment. It cuts the list to the setting and reports the rest as "+N more". With no GitHub project it says "No GitHub projects".

### One window, two tooltips

The Remote button and the menu's Open the Ledger item are separate tooltips, using the `remoteHover` and `ledgerHover` IPC messages. They draw into one window through `TooltipSlot` (`widget/src/main/tooltipSlot.ts`). The most recently presented content wins. The window hides only when neither tooltip has content. So the sign-in code appearing on ready and going away does not take a hovered projects list with it.

The slot tells the draw which source the content came from, so each source has its own anchor. Remote status goes under the widget with `placeTooltip`. The projects list goes beside the menu with `placeBeside` (`widget/src/main/remoteTooltip.ts`): to the left of it, or to the right when there is no room, with its top level with the menu's and clamped into the work area. It therefore never covers the menu. If the menu is not shown when the content arrives, the list falls back to the widget's `placeTooltip` spot. Closing the menu clears the projects hover, because the pointer-leave never arrives once the window is hidden.

`tooltipSize` sizes the window. The projects page draws every line 20 px tall, so its height follows the line count. Values are set as text, never markup.

## Break timer

After a stretch of work the widget opens a small break window with one neck workout. Requirements are in the break-timer capability's spec; this section says how the code meets them.

### Timer

`BreakTimer` (`widget/src/main/breakTimer.ts`) is pure, with an injected clock. The main process ticks it once a second. Each tick adds the time since the last one, at most 5 s. It adds only while the AFK switch is off, so sleep adds one tick rather than hours. The AFK state is the latest one the 2 s poll saw, so it can lag by up to 2 s.

The count starts at zero on every launch. It starts at zero again when the break window closes.

The break length is `widget.break_minutes` from `GET /api/settings`: 1 to 240, 60 until set. It is read every 30 seconds (`BREAK_MINUTES_POLL_MS`) through `fetchBreakMinutes`. `fetchBreakMinutes` keeps its last value when the backend does not answer. A new value applies to a count in progress.

### Workout folders

There are two folders: the starter folder and the personal folder. The starter folder is committed and holds the shipped stretches. The personal folder is listed in `.gitignore` and is created when missing. Your own files go in the personal folder.

Both sit under `widget/workouts/`, named `starter` and `mine`. The relative paths are constants in `widget/src/main/workouts.ts`. All workouts from both folders form one pool.

### What a workout is

A workout is a video file directly in a folder, named after the file. Video formats are mp4, webm, m4v, ogv or mov.

Or it is a subfolder of images with a `workout.yaml`, named after the folder. Image formats are png, jpg, gif, svg or webp.

### The YAML file

It has one field, `images`, a non-empty list. Each entry has two fields:

- `file`: a path inside the workout's folder that exists.
- `seconds`: a number above 0 and up to 600.

The images show in list order for their seconds.

If a personal image folder has no YAML file, the widget writes one. That file lists every image in natural file-name order (`2.png` before `10.png`) at 20 s each. It writes with an exclusive flag, so an existing file is never replaced. It never writes into the starter folder.

A workout is left out, with a note, for any of these: an unreadable file, a bad field, a missing image, or an entry that leaves the folder (absolute path, `..` or a link). The note shows in the break window.

### Serving files

The break page gets files only through the `ledger-workout://<root>/<path>` scheme. The code is `widget/src/main/workoutProtocol.ts`; the root is `starter` or `mine`. The handler resolves the real path. It answers 404 unless the path is still inside that folder. It forwards the `Range` header so a video can seek.

The scheme is registered as privileged before the app is ready. Its handler is registered afterwards.

### The break window

The code is `widget/src/main/breakWindow.ts`, with the page `widget/src/renderer/breakWindow.html`. It is a separate, frameless, always-on-top, sandboxed window. It has its own preload and CSP: `default-src 'none'`, images and media only from the workout scheme.

It is focusable so its buttons work. It is shown with `showInactive`, so typing in another window never presses Start. At most one exists. A break that comes due while one is open is ignored.

It shows the workout's name with Start, Skip and Close. Nothing plays until Start. Skip picks a different workout when there is more than one (`pickWorkout`). After Skip it waits for Start again, even during play. Close destroys the window from any state.

With no valid workout, the page shows a note and only Close. A video that cannot play shows a note and keeps Skip and Close.

### State

`BreakController` (`widget/src/main/breakController.ts`) holds the chosen workout. It also holds whether the break is idle, playing or finished. It is independent of Electron: tests pass a fake window.

It sends the page one `breakState` message. The page sends `breakStart`, `breakSkip`, `breakClose` and `breakFinished`. Each is checked in the handler. The page steps images with timers and reports the end.

### Countdown in the top bar

The main process pushes `{remainingSeconds, paused}` to the list window once a second, on the `breakCountdown` channel. It also pushes once when the page finishes loading. The value is `BreakTimer.remaining` for the same break length the tick uses. It is 0 while a break is due or the break window is open. That rule is `breakCountdown` in `widget/src/main/breakTimer.ts`. `paused` is the AFK flag.

The page draws the value as `m:ss` in `#countdown`, the first child of `.actions`. The tooltip reads like "Next break in 42 min 10 s", with "(paused, AFK on)" while paused. `data-state="paused"` dims it.

The collapsed pill hides it by CSS only. Pushes carry on, so the right time shows on expanding. A new break length shows after the next once-a-minute read.

### The list window is untouched

The list window is always open. Closing the break window therefore cannot fire `window-all-closed`. The widget keeps running.

## Window

### Position and size

The last position and size persist to `widget-state.json` under Electron's `userData`. They are clamped onto a visible display on load, in `widget/src/main/state.ts`.

The header holds the break countdown, Remote, More and `–`, after the summary, with Remote, More and `–` all 22 px tall. The `–` collapses the window to a one-line pill (count and pending count) that keeps only the summary and that button. It expands the window again on a second click. Collapsing also closes the More menu.

### Auto height

The renderer measures its header, rows and note after every render. It sends the height over IPC (`setContentHeight`). The main process resizes only the height, keeping position and width. It grows up to 10 rows, then the list scrolls. While collapsed, the report is ignored. Expanding restores the last content height.

### Single instance and tray

A second launch focuses the running widget (`requestSingleInstanceLock`). The window has no taskbar entry. The tray menu has four entries (hiding the widget from it also closes the More menu):

- Open Ledger
- Start backend
- Show/Hide widget
- Quit

### Opacity

The More menu's Opacity item steps the background opacity, 10 to 100%, 10 points a press (see [More menu](#more-menu)). The text does not fade. The value is remembered with the window position.

A transparent frameless window may not be resizable by dragging on Windows.

## Related pages

- [Testing](../Testing.md) covers the suites.
- [Hooks](Hooks.md) covers the toast the click action mirrors.
