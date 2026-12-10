# Backend: live sessions and prompts

This page explains how the backend tracks running Claude Code sessions, holds their blocking prompts so the dashboard can answer them, and runs Remote mode. See the [Glossary](../Glossary.md) for live session, pending decision, auto-approve, Remote mode and relay hook.

> Requirements live in `openspec/specs/remote-session-control/spec.md`. This page describes how the code meets them, not what it must do.

## `LiveSnapshot`

### What it is

`api/app/domain/live_snapshot.py` defines `LiveSnapshot`. It is a lock-guarded, TTL-coalesced wrapper (`LIVE_TTL_SECONDS = 1.0`). It wraps `claude_sessions.load_sessions()` plus `tail.live_context()` per session.

Claude Code writes one registry file per process, so two processes can share one session id. This happens when a portal terminal continues or resumes a session that still runs elsewhere. `LiveSnapshot` merges the loaded entries by session id, so each session is one item. The entry with the latest `updated_at` wins; ties go to the later `started_at`, then the higher pid, and a missing time counts as oldest. The merged list keeps the registry's newest-first order and is what the items, the working-directory lookup and the session memory's `on_refresh` all see. Each item keeps `pid` (the winner's) and adds `pids`, every process id of the session with the winner first.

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

The prompts come from the optional relay hook. See [Hooks](../Services/Hooks.md). A `PermissionRequest` hook fires only when Claude Code is about to show a dialog. That is a tool-permission prompt or an `AskUserQuestion`. It runs alongside the terminal dialog, not in front of it.

It POSTs the prompt to `/api/sessions/{id}/decisions`. That route `register()`s the prompt, with an API-generated id, since Claude Code supplies none. It then awaits the prompt in `request_decision()`.

### Whichever surface answers first wins

A dashboard answer resolves the waiting request (`answer()`). The hook hands that back to Claude Code as the decision.

A terminal answer is never heard directly. So `sweep()` clears the prompt when the session's transcript shows a new `user` line, stamped after the prompt was registered. That `user` line is the tool result. Only `user` lines count. `assistant` and bookkeeping lines can appear while a dialog is still open.

`sweep()` then releases the hook with "no answer", so it exits. A 30-minute maximum age is the backstop.

### Portal prompts

A portal session is one the Ledger's own session host runs through the Claude Agent SDK. It has no terminal dialog, so the host registers each permission request itself by posting to the same `POST /api/sessions/{id}/decisions` route with `portal: true`. The prompt carries a `portal` flag in `PendingDecisions`.

A portal prompt skips both the transcript sweep and the 30-minute maximum age, because nothing else could have answered it and a timeout would silently decide for the person. It waits until a person or auto-approve answers it. If the held request is cancelled, the prompt is withdrawn so no surface shows it. A relayed prompt keeps the behaviour above unchanged.

The route watches the host's connection (`request.is_disconnected()`, polled every half second) and cancels the wait when it drops, which happens on Stop, end or process death. The session host sets `LEDGER_PORTAL_SESSION=1` on its Claude processes, and the relay hook exits silently when it is set (see [Hooks](../Services/Hooks.md)), so a prompt is never registered twice. Auto-approve and the Remote mode gate apply to portal prompts exactly as to relayed ones.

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

> Requirements live in the [browser-terminal](../../openspec/specs/browser-terminal/spec.md) and [device-pairing](../../openspec/specs/device-pairing/spec.md) specs; the design is in the [archived change](../../openspec/changes/archive/2026-11-30-add-browser-terminal/design.md). This section covers the start targets, the Live link and the guard hook. The routes are in [API routes](API-Routes.md#terminals-portal-sessions), the session host in [Setup and run](../Contributing/Setup-And-Run.md), and device pairing in [Security](Security.md#device-pairing).

A [portal session](../Glossary.md#portal-session) is an interactive Claude Code started from the dashboard instead of from your own terminal. This section covers three of its pieces: the list of places it may start, how a terminal is linked to its Live entry, and the hook that keeps it inside its project.

### Start targets

`api/app/domain/start_targets.py` decides, and `api/app/services/terminal_target_service.py` reads the disk. `list_targets()` returns every listed project whose folder exists, plus each worktree inside it. `resolve_target(target_id)` returns one of those or `None`.

A worktree is any direct child of a recognised worktree folder (the built-in `.claude/worktrees` plus the user's configured ones) that holds a `.git` file. No git command runs. A listed project whose own path is a worktree is shown under its parent repo, not on its own. <!-- docs-check: ignore -->

The list is recomputed on every call, so a deleted project drops out at once. A start request names a target by id, never by path. The id is the first 16 hex characters of the SHA-256 of the normalised path (backslashes, no `..`, lower case). A stale or made-up id finds nothing.

Each target carries a guard root: the project folder, or for a worktree, the project that holds it. A worktree session can therefore reach the main checkout and its sibling worktrees.

### Linking a terminal to its Live entry

The Live list adds `terminal_id` (the portal session's id) to an item a portal terminal runs. `terminal_service.link_terminals` decides this once for both the Live router and the terminals list, by id equality: a Live item belongs to a running portal session whose `claude_session_id` equals the item's `session_id`. A new, resumed or continued session is linked the same way, because the host knows the Claude session id. There is no process matching.

### The session host's protocol and cleanup

The host publishes `protocol` (now 2, `HOST_PROTOCOL` in `api/app/core/terminal_host.py`) in its info file. A host with a lower number or none is from before the Agent SDK. An older host with no running session is stopped and replaced when the backend next needs it. A start beside an older host that still runs sessions is refused with a message to end those sessions, or to run `Stop-Ledger.ps1` and then `Start-Ledger.ps1`.

Every control request the backend sends carries `backend_url`, the loopback address the host posts permission prompts back to (`terminal_host_client.default_backend_url`). The host accepts only an `http://` loopback URL with an explicit port.

When a portal session dies, the host also removes the stale `~/.claude/sessions/<pid>.json` registry file its process left behind, so the session does not stay in the Live list.

### The guard hook

`api/app/terminal_guard.py` is a `PreToolUse` hook that the [session host](../Glossary.md#session-host) will add to each portal session's settings. It runs as `python -I terminal_guard.py`, uses only the standard library and imports nothing from `app`.

It reads the root from `LEDGER_TERMINAL_ROOT`, and allows everything when that is unset. Claude Code sends the tool call as JSON on stdin. For file tools it resolves `file_path`, `notebook_path` or `path` against the session's working directory. For `Bash` and `PowerShell` it splits the command into words and checks each word that looks like a path: a drive letter, a UNC path, a leading `~` or `/`, or a `..` part. Paths are compared case-insensitively.

A call outside the root is denied with a reason that names the root, so Claude sees why. Input it cannot read is allowed. This is a [guard hook](../Glossary.md#guard-hook) against mistakes, not a security boundary: a script file can still open other folders. The boundary for a stolen token is device pairing.

## Open repo

`POST /api/sessions/{id}/open-repo` shells out to `hooks/scripts/Open-ClaudeRepoWindow.ps1`. It uses `OPEN_REPO_SCRIPT` in `api/app/routers/sessions.py`, with `subprocess.run`, and the script unmodified. It passes a `claudecode://open?path=<url-encoded cwd>` URI.

The script is the repo's own copy, not the one installed under `%USERPROFILE%\.claude\hooks\`. So `api/` now depends on that file in `hooks/`, even though `hooks/` is otherwise standalone. It needs no install step, only that the API run from this checkout.
