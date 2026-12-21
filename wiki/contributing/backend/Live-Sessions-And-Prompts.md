# Backend: live sessions and prompts

This page explains how the backend tracks running Claude Code sessions, holds their blocking prompts so the dashboard can answer them, and runs Remote mode. See the [Glossary](../../Glossary.md) for live session, pending decision, auto-approve, Remote mode and relay hook.

> Requirements live in `openspec/specs/remote-session-control/spec.md`. This page describes how the code meets them, not what it must do.

## `LiveSnapshot`

### What it is

`api/app/domain/live_snapshot.py` defines `LiveSnapshot`. It is a lock-guarded, TTL-coalesced wrapper (`LIVE_TTL_SECONDS = 1.0`). It wraps `claude_sessions.load_sessions()` plus `tail.live_context()` per session.

Claude Code writes one registry file per process, so two processes can share one session id. This happens when a portal terminal continues or resumes a session that still runs elsewhere. `LiveSnapshot` merges the loaded entries by session id, so each session is one item. The entry with the latest `updated_at` wins; ties go to the later `started_at`, then the higher pid, and a missing time counts as oldest. The merged list keeps the registry's newest-first order and is what the items, the working-directory lookup and the session memory's `on_refresh` all see. Each item keeps `pid` (the winner's) and adds `pids`, every process id of the session with the winner first.

### Session status

Clients never read the registry's raw `status`. `api/app/domain/session_status.py` maps it into the typed `SessionStatus` enum: `busy` is `working`, `shell` is `working-in-background`, `idle` is `your-turn`, `waiting` is `needs-you`, any other word is `unknown` (shown neutral with its raw text), and an unreadable or missing file is `ended`. A pending Ledger prompt also makes a session `needs-you` (`prompt_service` folds it in). When several apply the order is `needs-you`, `working`, `working-in-background`, then `your-turn`, which a current handover turns into `handed-over`: the live snapshot (`LiveSnapshot`, with `read_handovers`) looks up each session's latest handover and the status applies while nothing changed in the session after it was written (`session_status.handover_is_current`: the registry `updated_at` and the transcript's last write are both older than the handover). A session that took a new prompt since shows its ordinary status, and a session whose process is gone is `ended` even with a handover. The label for a waiting session comes from the registry's `waitingFor`: "permission prompt" is "Needs permission", "input needed" is "Has a question", any other text is shown as is. `claude_sessions` parses `waitingFor` into `ClaudeSession.waiting_for`.

Quiet is a modifier on `working` and `working-in-background`, not a status. `LiveSnapshot` takes the newest modification time of the session's transcript and of the files in its `<session id>/subagents/` folder (`tail.transcript_activity_time`). When the session has been silent for at least the Quiet threshold (the `session_status.quiet_minutes` setting), the item's `quiet_minutes` is the whole minutes of silence, so it counts up. A session with no transcript file is never called quiet. Quiet is amber on every surface and nothing in the status set is red.

### Why it exists

N browsers or phones polling `/api/live` every ~2s cost about one recompute per second, rather than N. Those two modules' own caches assume a single caller. So every read of them from the API goes through this one lock.

### Which registry files count as live

`claude_sessions.load_sessions()` lists every file in `~/.claude/sessions/`, then keeps only the sessions a person could see running. It applies these rules in order:

- Running only: a file whose process is gone is dropped. `deps.py` passes `pid_is_alive` (from `infra`) into `LiveSnapshot`, which hands it to `load_sessions` as `is_running`. The check runs on every call, even for a file served from the mtime cache, and it covers both the list and `is_live_now()`. Repositories and domain never import `infra`, which is why the check is injected.
- No spares: a file with `"spare": true` (a pre-started idle worker, not a conversation) is dropped. A missing field means not a spare.
- One row per session ID: files that share a `sessionId` (an old and a new process on one resumed conversation) merge into the one with the greatest `updatedAt`, falling back to `startedAt`, then the higher pid. Dead files are dropped first, so a dead process never wins the merge.

Nothing is ended: a dropped process keeps running, and only the dashboard's view changes.

### Behavior

One session's `live_context()` raising leaves the others populated. That one session gets `context: null`.

`is_live_now()` bypasses the TTL for delete decisions. See the `DELETE /api/sessions/{id}` route in [API routes](API-Routes.md).

`cwd_for()` is used server-side only, never sent to a client. `latest_activity()` goes through the same lock and feeds the pending-prompt sweep below.

### The `compact` grade

Each item's `compact` grade comes from `tail.latest_activity()` and the pure `compact_grade.grade_compact`. `latest_activity()` returns the timestamp of the newest `user` line in the main transcript, so a tool result counts and sub-agent requests do not. A compaction writes new lines, so it restarts the clock too. The grade falls back to the session's `started_at` when there is no such line or the lookup fails. `started_at` is the conversation's first transcript timestamp, so reopening a session does not restart it.

The 45 and 55-minute limits are constants in `compact_grade`.

## `PendingDecisions`

### What it is

`api/app/domain/pending_decisions.py` defines `PendingDecisions`. It is the in-memory, lock-guarded store behind answering a live session's blocking prompts from the dashboard. It is in the same spirit as `LiveSnapshot`: nothing touches disk. It also holds the **Remote mode** switch.

### Where prompts come from

The prompts come from the optional relay hook. See [Hooks](../services/Hooks.md). A `PermissionRequest` hook fires only when Claude Code is about to show a dialog. That is a tool-permission prompt or an `AskUserQuestion`. It runs alongside the terminal dialog, not in front of it.

It POSTs the prompt to `/api/sessions/{id}/decisions`. That route `register()`s the prompt, with an API-generated id, since Claude Code supplies none. It then awaits the prompt in `request_decision()`.

### Whichever surface answers first wins

A dashboard answer resolves the waiting request (`answer()`). The hook hands that back to Claude Code as the decision.

A terminal answer is never heard directly. So `sweep()` clears the prompt when the session's transcript shows a new `user` line, stamped after the prompt was registered. That `user` line is the tool result. Only `user` lines count. `assistant` and bookkeeping lines can appear while a dialog is still open.

`sweep()` then releases the hook with "no answer", so it exits. A 30-minute maximum age is the backstop.

### Portal prompts

A portal session is one the Ledger's own session host runs through the Claude Agent SDK. It has no terminal dialog, so the host registers each permission request itself by posting to the same `POST /api/sessions/{id}/decisions` route with `portal: true`. The prompt carries a `portal` flag in `PendingDecisions`.

A portal prompt skips both the transcript sweep and the 30-minute maximum age, because nothing else could have answered it and a timeout would silently decide for the person. It waits until a person or auto-approve answers it. If the held request is cancelled, the prompt is withdrawn so no surface shows it. A relayed prompt keeps the behaviour above unchanged.

The route watches the host's connection (`request.is_disconnected()`, polled every half second) and cancels the wait when it drops, which happens on End session or process death. The session host sets `LEDGER_PORTAL_SESSION=1` on its Claude processes, and the relay hook exits silently when it is set (see [Hooks](../services/Hooks.md)), so a prompt is never registered twice. Auto-approve and the Remote mode gate apply to portal prompts exactly as to relayed ones.

### When `sweep()` runs

`sweep()` is not on a timer. `/api/live`, the pending-decision route and the answer route each run it first (`prompt_service.sweep`). So an already-answered prompt gives a 409 rather than "succeeding".

### Remote mode's access gate

The gate is only state here: `set_remote_mode`, `remote_mode` and `remote_mode_enabled`. It is in-memory and off after any backend restart. Only a local request can turn it on or off.

It is purely an access gate on other devices. The hook always registers prompts and never hides the terminal dialog. While it is off, a non-local request sees no pending prompt and cannot answer one. The PC's own browser always can (`prompt_service.can_see`).

## Auto-approve

### State

Auto-approve is per-session state in the same `PendingDecisions`. It is memory only and off after a backend restart. It lasts **8 hours**. That length is fixed and is not the Remote mode duration setting. It is forgotten once the session leaves `/api/live`. The functions are `set_auto_approve`, `auto_approve_enabled`, `auto_approve_owner`, `clear_auto_approve_by`, `last_auto_approved` and `prune_auto_approve`.

Each entry has an owner: `None` when the PC switched it on, otherwise the id of the paired device that did. The latest switch-on owns the entry and restarts its 8 hours. Switching off clears it whoever owns it.

### Who may switch it

The PC always may. Another device may only with a valid `x-ledger-device` credential while Remote mode is ready; the route calls `terminal_service.authorize`, the same check as the terminal routes, so a bare token, an unknown device, or Remote mode being off is a 403.

A device's entry lasts only as long as the Remote mode session that allowed it. It ends when Remote mode turns off or expires (`set_remote_mode` and the expiry check drop every device-owned entry), and when that device is revoked (`terminal_service.connect_device_events` registers `clear_auto_approve_by` with `device_service.on_revoke`). Entries the PC set are untouched by either.

### How it answers

While it is on, `request_decision()` answers `allow` the moment a prompt registers. `auto_approve_service.set_enabled` also approves what is already pending (`approve_pending`). It serves `POST /api/sessions/{id}/auto-approve`. That route is open to the PC or a proven paired device (see above), and 404 unless the session is live.

### Races

The flag is set before the pending prompts are scanned. A prompt is registered before the flag is read. So a prompt racing the switch is caught by one side. `answer()` is False for a prompt already gone, so a prompt is answered once.

### What qualifies

`api/app/domain/auto_approve_policy.py`'s `is_auto_approvable` decides. It never approves `AskUserQuestion` or `ExitPlanMode`.

For `Bash` and `PowerShell`, it never approves an unreadable command. For `Bash` and `PowerShell`, it never approves a command matching `DANGEROUS_COMMAND_PATTERNS`. Examples are `sudo`, `rm -rf`, forced pushes, `curl | sh`, disk formatting, shutdown, and similar.

That list is a best-effort regex guard, **not a security boundary**. Obfuscation or a script file can slip past it.

### Logging and the UI wait

An automatic approval logs `prompt.auto_approved` with the session id and the tool name, an answer logs `prompt.answer` with the session id, the prompt id and the decision kind (`allow`, `deny` or `answer`), and switching auto-approve logs `auto_approve.set` with the session id and the new state. No event carries `tool_input`, a typed deny reason or the answers to a question; see the [Logging catalog](Logging.md#live-prompts-and-auto-approve). `relay_hook_seen` is set by the first `register()` since the backend started, relayed or portal. `/api/meta` reports it as true also while the session host lists a running session (`prompt_service.auto_approve_available`), so a portal session offers the switch before its first prompt. It is what the UIs wait for before offering the switch.

## `RemoteGateway`

### What it is

`api/app/infra/remote_gateway.py` defines `RemoteGateway`, the lifecycle behind Remote mode. `POST /api/remote-mode` calls `start()` and `stop()`, which return at once.

### The state machine

It runs off, then `starting`, then `ready` or `failed`. `starting` has a `step`: `docker`, `frontend` or `gateway`. `failed` has a `reason`, shown for 30 s. `/api/meta.remote_mode` reports `{enabled, expires_at, state, step, reason}`.

### The gate and the timer

Only at `ready` does it open the access gate above and start the expiry timer. Its length is the saved Remote mode duration (8 hours until set; see [API routes](API-Routes.md)). `RemoteGateway` reads it once through `lifetime_seconds`, schedules the shut-off with it and hands the same number to `PendingDecisions.set_remote_mode`, so the countdown shown and the real shut-off agree. A new setting applies to the next session only.

These close the gate and run `docker compose down`:

- turning off
- the timer
- a failure
- a newer `start()`

It stops the frontend only if it started it.

### Logging

Switching Remote mode on or off logs `remote.enable` or `remote.disable` from `remote_service.set_enabled`, and showing the sign-in QR logs `remote.sign_in_code_issued` with the number of addresses. `RemoteGateway` logs `remote.failed` (with the step and the traceback) for an unexpected exception and `remote.compose_down_failed` when `docker compose down` does not succeed. No event carries the access token, the sign-in link or a QR image; see the [Logging catalog](Logging.md#remote-mode).

### Testing seam

It knows nothing about HTTP. Everything touching the machine goes through a `System` object. That is `api/app/infra/remote_system.py`'s `RealSystem`: Docker Desktop, `docker compose`, the frontend process and port probes. Tests replace it with a fake and never run it for real.

### The sign-in QR

`GET /api/remote-mode/qr` returns the sign-in code as an SVG, plus the token-free address and the expiry. Local requests only. 409 unless `ready`.

## Portal terminals

> Requirements live in the [browser-terminal](../../../openspec/specs/browser-terminal/spec.md) and [device-pairing](../../../openspec/specs/device-pairing/spec.md) specs; the design is in the [archived change](../../../openspec/changes/archive/2026-11-30-add-browser-terminal/design.md). This section covers the start targets, the Live link and the guard hook. The routes are in [API routes](API-Routes.md#terminals-portal-sessions), the session host in [Setup and run](../Setup-And-Run.md), and device pairing in [Security](Security.md#device-pairing).

A [portal session](../../Glossary.md#portal-session) is an interactive Claude Code started from the dashboard instead of from your own terminal. This section covers three of its pieces: the list of places it may start, how a terminal is linked to its Live entry, and the hook that keeps it inside its project.

### Start targets

`api/app/domain/start_targets.py` decides, and `api/app/services/terminal_target_service.py` reads the disk. `list_targets()` returns every listed project whose folder exists, plus each worktree inside it. `resolve_target(target_id)` returns one of those or `None`.

A worktree is any direct child of a recognised worktree folder (the built-in `.claude/worktrees` plus the user's configured ones) that holds a `.git` file. No git command runs. A listed project whose own path is a worktree is shown under its parent repo, not on its own. <!-- docs-check: ignore -->

The list is recomputed on every call, so a deleted project drops out at once. A start request names a target by id, never by path. The id is the first 16 hex characters of the SHA-256 of the normalised path (backslashes, no `..`, lower case). A stale or made-up id finds nothing.

Each target carries a guard root: the project folder, or for a worktree, the project that holds it. A worktree session can therefore reach the main checkout and its sibling worktrees.

### Permission modes

A portal session has one permission mode, which says when Claude Code asks before it acts. `PERMISSION_MODES` in `api/app/core/terminal_host.py` lists the four values, and the page names them like this:

- `default`: "Ask each time". Claude asks before it edits a file or runs a command.
- `acceptEdits`: "Accept edits". File edits go through and commands still ask.
- `plan`: "Plan only". Claude says what it would do and changes nothing.
- `bypassPermissions`: "Auto-approve" (it was called "Ask nothing" before). Nothing asks first.

`bypassPermissions` is in `PC_ONLY_PERMISSION_MODES`. Only the PC may start a session in it (`POST /api/terminals` with `permission_mode`, see [API routes](API-Routes.md#post-apiterminals)) or switch a running session to it (a `set_mode` frame from another device is refused). The mode a session starts in is passed to the host as `permission_mode`, and the host refuses a value outside the list.

This mode is not the per-session [auto-approve](#auto-approve) switch above. The switch lives in `PendingDecisions`, lasts 8 hours and answers `allow` to prompts that Claude Code does ask (never `AskUserQuestion` or `ExitPlanMode`). The Auto-approve mode changes Claude Code itself so those prompts are never asked, so nothing reaches the dashboard to answer. The two can be on together, and the names are the same only by history.

### Model and worktree on a session

A session's record (`GET /api/terminals` rows and the host's session record) and its `status` socket frame carry two more fields, `model` and `worktree`.

`model` is the model id Claude Code reports, read in the session host from the SDK's init data and from each `AssistantMessage`. It is `null` until the first reply, because the init message arrives only when the first turn starts. The host sends a status frame for it only when the id changes.

`worktree` is the worktree's name, decided by the backend when the session starts, by `worktree_name` in `api/app/domain/start_targets.py`. It uses the name found in the target's path, else the path's last part for a worktree target, and is `null` for a project's own folder. It is stored on the `SessionTarget`, so it never changes during the session.

### Background tasks on a session

The host keeps each portal session's background tasks (shell commands, sub-agents and workflows Claude Code runs on its own) in `api/app/terminal_host/tasks.py`. `TaskBook` is pure, with no I/O, and `Session` feeds it the SDK's four task messages. A viewer that reconnects gets only the current turn replayed, so the host owns the list and sends it whole as a `tasks` frame (see [API routes](API-Routes.md#terminals-portal-sessions)) after `status` on connect and on every change. A progress message that changes nothing the item shows (same last tool) sends no frame.

- A task starts as running when its started message arrives. Either a notification or an update with a terminal status (completed, failed, stopped, killed) ends it. Stopped and killed show as done, and `end_status` keeps the SDK's word.
- The name is the sub-agent type, read from the started message's `subagent_type`, else from the Agent tool call that started it, else the task type, else the description.
- The list holds at most 20 (`MAX_BACKGROUND_TASKS`). Finished tasks stay until the session ends. When a 21st starts, the oldest done task goes, else the oldest failed one. If all 20 are still running or waiting, the new task is not listed and is counted in `omitted`.
- `Session.mark_exited()` marks running and waiting tasks `unfinished: true` and sends the frame before the exit. End session and a crash both go through it.

### Heartbeat frame

The host sends `{"type": "heartbeat"}` to a viewer after `HEARTBEAT_INTERVAL_S` (2 seconds, in `api/app/terminal_host/server.py`) with no other frame to that viewer, so a quiet session still shows a live link. A viewer that keeps receiving frames gets none. The socket relay passes it through unchanged, and the page treats any frame, heartbeat included, as proof the link is alive. The frame is additive, so `HOST_PROTOCOL` stays 2.

### Missing folder

`Session.check_folder()` (`api/app/terminal_host/sessions.py`) asks the host whether the session's folder still exists (`Path.is_dir()`) and sets `folder_missing`, which every status frame carries. It runs at attach, on each idle heartbeat tick (the 2-second tick above, in `server.py`) and at exit. A change broadcasts a new status frame to every viewer. A running session latches the flag: once true it stays true, because the process keeps the deleted folder as its working directory. After an exit the flag is re-read on each check, so a restored folder clears it. On the change to true, running and waiting tasks become `unfinished: true` and a tasks frame follows.

While a running session is latched, `send`, `set_mode` and `end_task` are refused with an error frame that names only the folder's base name, never the full path. Interrupt and End session still work. A new session starts through `POST /api/terminals/{id}/start-fresh` ([API routes](API-Routes.md)); the old conversation stays, read-only.

### Changes baseline

When a portal session starts, `terminal_service._start_in` reads the folder's `HEAD` commit (`rev_parse_head` in `api/app/infra/git_changes.py`, run in a thread) and sends it to the host as the optional `base_commit` of the start request. The host keeps it on the session record. A new, continue and resume start all do this, and a resume takes a fresh baseline: the changes of the earlier run are not counted again. The field is additive, so `HOST_PROTOCOL` stays 2. A folder with no commit, or that is not a repository, gives no baseline and the start still succeeds.

A session started before this was recorded has no `base_commit`, so its changes answer `no_baseline`. The routes that read it are `GET /api/terminals/{id}/changes` and its diff route in [API routes](API-Routes.md#get-apiterminalsidchanges).

### Linking a terminal to its Live entry

The Live list adds `terminal_id` (the portal session's id) to an item a portal terminal runs. `terminal_service.link_terminals` decides this once for both the Live router and the terminals list, by id equality: a Live item belongs to a running portal session whose `claude_session_id` equals the item's `session_id`. A new, resumed or continued session is linked the same way, because the host knows the Claude session id. There is no process matching.

### The session host's protocol and cleanup

The host publishes `protocol` (now 2, `HOST_PROTOCOL` in `api/app/core/terminal_host.py`) in its info file. A host with a lower number or none is from before the Agent SDK. An older host with no running session is stopped and replaced when the backend next needs it. A start beside an older host that still runs sessions is refused with a message to end those sessions, or to run `Stop-Ledger.ps1` and then `Start-Ledger.ps1`.

Every control request the backend sends carries `backend_url`, the loopback address the host posts permission prompts back to (`terminal_host_client.default_backend_url`). The host accepts only an `http://` loopback URL with an explicit port.

When a portal session dies, the host also removes the stale `~/.claude/sessions/<pid>.json` registry file its process left behind, so the session does not stay in the Live list.

### The guard hook

`api/app/terminal_guard.py` is a `PreToolUse` hook that the [session host](../../Glossary.md#session-host) will add to each portal session's settings. It runs as `python -I terminal_guard.py`, uses only the standard library and imports nothing from `app`.

It reads the root from `LEDGER_TERMINAL_ROOT`, and allows everything when that is unset. Claude Code sends the tool call as JSON on stdin. For file tools it resolves `file_path`, `notebook_path` or `path` against the session's working directory. For `Bash` and `PowerShell` it splits the command into words and checks each word that looks like a path: a drive letter, a UNC path, a leading `~` or `/`, or a `..` part. Paths are compared case-insensitively.

A call outside the root is denied with a reason that names the root, so Claude sees why. Input it cannot read is allowed. This is a [guard hook](../../Glossary.md#guard-hook) against mistakes, not a security boundary: a script file can still open other folders. The boundary for a stolen token is device pairing.

## Open repo

`POST /api/sessions/{id}/open-repo` shells out to `hooks/scripts/Open-ClaudeRepoWindow.ps1`. It uses `OPEN_REPO_SCRIPT` in `api/app/routers/sessions.py`, with `subprocess.run`, and the script unmodified. It passes a `claudecode://open?path=<url-encoded cwd>` URI.

The script is the repo's own copy, not the one installed under `%USERPROFILE%\.claude\hooks\`. So `api/` now depends on that file in `hooks/`, even though `hooks/` is otherwise standalone. It needs no install step, only that the API run from this checkout.

## Checkpoint summariser

Every 1 or 2 hours (the `checkpoints.interval_hours` setting, 1 until set) the Ledger writes a short summary, called a checkpoint, of each session's new transcript lines, so the Timeline can show where a session is. The code is `api/app/checkpoint_loop.py` (the timer), `api/app/services/checkpoint_service.py` (the job) and `api/app/infra/claude_cli.py` (the model call).

- The timer checks once a minute and runs when the interval has passed. The first run is one interval after the app starts, so starting the app never spends plan usage at once.
- The job takes the sessions whose transcript changed in the last 24 hours, newest first, at most 10 per run. For each it reads the lines after the `through_line` of the latest good checkpoint, keeps the user and assistant text (each cut at 2,000 characters, the whole prompt at 30,000, newest kept) and adds the previous summary. A session with no new text gets no call and no row.
- The call is `claude -p --model haiku --disable-slash-commands --strict-mcp-config --allowedTools "" --tools ""`, never `--bare`, with the prompt on standard input and no console window (`NO_WINDOW`). Tests replace `checkpoint_service.cli`; none starts `claude`.
- A failure (Claude not found, signed out, non-zero exit, timeout, empty answer) saves a `failed` checkpoint with a short reason and no position, so the same lines are tried again. The same failure twice in a row adds no second row. The Timeline card shows the reason and a Retry button, which calls `POST /api/sessions/{id}/checkpoints/retry`.
- **Plan usage.** Each checkpoint sends the new transcript lines to Claude through the user's own Claude Code login and counts against their plan usage. The Settings card says so. The 24-hour window, the 10-session cap and the 30,000-character cap bound it.

## Handover writer

When a live session has been `your-turn` for `handover.after_minutes` (Settings, 20 until set, 5 to 240) the Ledger writes a handover: goal, done, open decisions, next step and files touched. The code is `api/app/handover_loop.py` (a timer that ticks once a minute), `api/app/services/handover_service.py` (the job) and the same `api/app/infra/claude_cli.py` wrapper, called with `--model sonnet`.

- **Who is due.** A live session whose status is `your-turn` (so nothing runs: a shell, a subagent or a prompt makes it another status), whose last change (`LiveSnapshot.last_change`) is old enough, that has no current handover and has no failed attempt since that change. At most 3 per tick.
- **The call.** The whole transcript's user and assistant text (each message cut at 2,000 characters, the whole prompt at 60,000, newest kept) plus the latest good checkpoint. The answer is cut at 8,000 characters. Tests replace `handover_service.cli`; none starts `claude`.
- **Saved twice.** In the `handovers` table (the pointer is the file name) and as `handover-<title>-<session id start>.md` in Claude Code's project memory folder, `<projects dir>/<project folder name>/memory/`, with front matter, plus one line in that folder's `MEMORY.md` (other lines are kept, a file is listed once). A memory folder that cannot be written is logged and the row is saved with an empty pointer. Tests point the projects folder at a throwaway one.
- **Handed over, Ended.** Handed over is a live state. When the session takes a new prompt it is Working, and Your turn again after that, until a newer handover is written. When its process exits it is Ended (Completed on the Timeline); the handover stays readable and Resume from handover stays available.
- **Failure.** A failed run (the same reasons as a checkpoint) is stored in `handover_failures`, one row per session. The timer skips that session until it changes, so a failure does not repeat; the card shows "Handover could not be written" with the reason and a Retry, which calls `POST /api/sessions/{id}/handover/retry`.
- **Resume from handover.** `POST /api/sessions/{id}/resume-from-handover` (local only, CSRF header required) starts a new portal session in the folder the old one ran in (the same folder is the same branch), checked against the offered start targets exactly as Resume is, and sends it the handover as its first message. The response is the session row plus `seeded`. A remote device gets 403.
- **Plan usage.** Each handover sends up to 60,000 characters of the conversation to Sonnet through the user's own Claude Code login and counts against their plan usage, more than a checkpoint. The Settings card says so. The wait, the per-tick cap and one handover per quiet spell bound it.

### Headless runs are left out

The summariser's `claude -p` runs would otherwise appear as sessions. They run in `<data folder>/.ledger/summariser` (`api/app/core/headless.py`) with the environment variable `LEDGER_HEADLESS=1`. `claude_sessions.load_sessions` and the transcript scanner skip any session whose working folder is inside that folder, so they never reach Live, the Timeline, the lists or checkpointing. The relay, lineage and chime hooks exit at once when `LEDGER_HEADLESS` is set. See [Hooks](../services/Hooks.md).
