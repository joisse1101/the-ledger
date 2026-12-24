# Backend: live sessions and prompts

This page explains how the backend tracks running Claude Code sessions, holds their blocking prompts so the dashboard can answer them, and runs Remote mode. See the [Glossary](../../Glossary.md) for live session, pending decision, auto-approve, Remote mode and relay hook.

> Requirements live in `openspec/specs/remote-session-control/spec.md`. This page describes how the code meets them, not what it must do.

## `LiveSnapshot`

### What it is

`api/app/domain/live_snapshot.py` defines `LiveSnapshot`. It is a lock-guarded, TTL-coalesced wrapper (`LIVE_TTL_SECONDS = 1.0`). It wraps `claude_sessions.load_sessions()` plus `tail.live_context()` per session.

Claude Code writes one registry file per process, so two processes can share one session id. This happens when a session is continued or resumed while it still runs elsewhere. `LiveSnapshot` merges the loaded entries by session id, so each session is one item. The entry with the latest `updated_at` wins; ties go to the later `started_at`, then the higher pid, and a missing time counts as oldest. The merged list keeps the registry's newest-first order and is what the items, the working-directory lookup and the session memory's `on_refresh` all see. Each item keeps `pid` (the winner's) and adds `pids`, every process id of the session with the winner first.

### Session status

Clients never read the registry's raw `status`. `api/app/domain/session_status.py` maps it into the typed `SessionStatus` enum: `busy` is `working`, `shell` is `working-in-background`, `idle` is `your-turn`, `waiting` is `needs-you`, and an unreadable or missing file is `ended`. There is no unknown status: a word outside that list gives no status (`None`), so the item's `status` is null and the surfaces show no badge, only the raw text. A pending Ledger prompt also makes a session `needs-you` (`prompt_service` folds it in).

`session_status.resolve_status(running_status, running, handover_open)` is the one function that picks the status every surface shows (`/api/live`, the Timeline, the sessions list and the report). The order is `needs-you`, `working`, `working-in-background`, then an open handover over `your-turn` and `ended`. `handover_open` means the session has a handover whose [follow-up](../../Glossary.md#follow-up) is Waiting or missing (`LiveSnapshot` looks the handover up with `read_handovers`), so a session stays `handed-over` after its process is gone, until the follow-up is Done. A running session whose word is not listed has no status even with a handover. `/api/live` still lists only running processes, so a running idle session with a handover shows `handed-over` there; the process-less ones appear on the Timeline and the lists.

The label for a waiting session comes from the registry's `waitingFor`: "permission prompt" is "Needs decision: <tool>" (just "Needs decision" when no tool name is known), "input needed" is "Asking a question", any other text is shown as is. `claude_sessions` parses `waitingFor` into `ClaudeSession.waiting_for`.

`claude_call_block_reason(status)` says why a Claude call (Summarise, Write handover) is refused for a session, or returns `None` when it may run. A `working` or `working-in-background` session gives "A turn is running. Wait until it ends.", `needs-you` gives "Answer the question first.", and no status gives "Status could not be read."; every other status may run. The web mirrors it in `web/src/lib/sessionStatus.ts`, and both are tested against the same table of cases.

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

### When `sweep()` runs

`sweep()` is not on a timer. `/api/live`, the pending-decision route and the answer route each run it first (`prompt_service.sweep`). So an already-answered prompt gives a 409 rather than "succeeding".

### Remote mode's access gate

The gate is only state here: `set_remote_mode`, `remote_mode` and `remote_mode_enabled`. It is in-memory and off after any backend restart. Only a local request can turn it on or off.

It is purely an access gate on other devices. The hook always registers prompts and never hides the terminal dialog. While it is off, a non-local request sees no pending prompt and cannot answer one. The PC's own browser always can (`prompt_service.can_see`).

## Auto-approve

### State

Auto-approve is per-session state in the same `PendingDecisions`. It is memory only and off after a backend restart. It lasts **8 hours**. That length is fixed and is not the Remote mode duration setting. It is forgotten once the session leaves `/api/live`. The functions are `set_auto_approve`, `auto_approve_enabled`, `last_auto_approved` and `prune_auto_approve`.

The latest switch-on restarts the entry's 8 hours, and switching off clears it.

### Who may switch it

Only the PC. The route `POST /api/sessions/{id}/auto-approve` checks `is_local` and answers 403 to any other request, even with a valid access token, because a switch lets Claude run tools without asking and the access token alone is not enough proof that the person is at the PC. Other devices see the state in `/api/live` (`auto_approve`) but cannot change it.

### How it answers

While it is on, `request_decision()` answers `allow` the moment a prompt registers. `auto_approve_service.set_enabled` also approves what is already pending (`approve_pending`). It serves `POST /api/sessions/{id}/auto-approve`. That route is open to the PC only (see above), and 404 unless the session is live.

### Races

The flag is set before the pending prompts are scanned. A prompt is registered before the flag is read. So a prompt racing the switch is caught by one side. `answer()` is False for a prompt already gone, so a prompt is answered once.

### What qualifies

`api/app/domain/auto_approve_policy.py`'s `is_auto_approvable` decides. It never approves `AskUserQuestion` or `ExitPlanMode`.

For `Bash` and `PowerShell`, it never approves an unreadable command. For `Bash` and `PowerShell`, it never approves a command matching `DANGEROUS_COMMAND_PATTERNS`. Examples are `sudo`, `rm -rf`, forced pushes, `curl | sh`, disk formatting, shutdown, and similar.

That list is a best-effort regex guard, **not a security boundary**. Obfuscation or a script file can slip past it.

### Logging and the UI wait

An automatic approval logs `prompt.auto_approved` with the session id and the tool name, an answer logs `prompt.answer` with the session id, the prompt id and the decision kind (`allow`, `deny` or `answer`), and switching auto-approve logs `auto_approve.set` with the session id and the new state. No event carries `tool_input`, a typed deny reason or the answers to a question; see the [Logging catalog](Logging.md#live-prompts-and-auto-approve). `relay_hook_seen` is set by the first `register()` since the backend started. `/api/meta` reports it (`prompt_service.auto_approve_available`), and it is what the UIs wait for before offering the switch.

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

## Open repo

`POST /api/sessions/{id}/open-repo` shells out to `hooks/scripts/Open-ClaudeRepoWindow.ps1`. It uses `OPEN_REPO_SCRIPT` in `api/app/routers/sessions.py`, with `subprocess.run`, and the script unmodified. It passes a `claudecode://open?path=<url-encoded cwd>` URI.

The script is the repo's own copy, not the one installed under `%USERPROFILE%\.claude\hooks\`. So `api/` now depends on that file in `hooks/`, even though `hooks/` is otherwise standalone. It needs no install step, only that the API run from this checkout.

## Claude on request

Nothing in the Ledger starts `claude` by itself. No timer, startup task, setting or MCP tool does, and a run starts only from a user-started action behind a confirmation. Two actions exist on a session (Summarise, Write handover) and one on the progress report (Summarise missing notes). All three share the same rules.

- **Estimate first.** `plan(session_id)` in `checkpoint_service` and `handover_service` builds the exact prompt the run would send and returns `{model, input_tokens, reply_cap_tokens, nothing_new}`. The tokens are the prompt's length in characters divided by 4, rounded up, worked out without calling Claude. The run uses the same prompt builder, so the estimate cannot drift from it. The dialog shows tokens only, never dollars.
- **Confirmation.** A run route needs `{confirmed: true}` in its body. Without it the request is invalid (422) and nothing runs. The estimate is for display; the server never trusts a client-sent estimate.
- **Availability.** `claude_actions_service` finds the session's status and applies `claude_call_block_reason`: on for Your turn, Ended and Handed over, off for Working and Working in background ("A turn is running. Wait until it ends.") and Needs you ("Answer the question first."). The estimate route and the run route both answer 409 with that reason.
- **PC only.** The estimate and run routes answer 403 "Only on the PC the Ledger runs on." to a request that is not from this machine (see [Security](Security.md)).
- **In-flight state.** A run answers 202 and works on a thread of `claude_run_service`, an in-memory registry with one run per key (a session id, or one key for the report batch). A second run for the same key is 409 "Already running." The entry holds `action`, `model`, `state` (`running`, `done` or `failed`), `error`, `finished_at` and `result`, and is kept until the next run for that key or a restart. The Timeline card's `claude.run` shows it, so a reload still shows Running and "You can leave this page" is true. A failure is also saved in the store, so it survives a restart.

## Checkpoint summariser

The Ledger writes a short summary, called a checkpoint, of a session's new transcript lines, so the Timeline can show where a session is. It starts only when the user presses Summarise and confirms. The code is `api/app/services/checkpoint_service.py` (the job) and `api/app/infra/claude_cli.py` (the model call).

- The job summarises one session: it reads the lines after the `through_line` of the latest good checkpoint, keeps the user and assistant text (each message cut at 2,000 characters, the whole prompt at 30,000, newest kept) and adds the previous summary. A session with no new text gets no call and no row; the run then fails with "Nothing new to summarise".
- **Caps.** The prompt carries at most 30,000 characters (7,500 tokens). The stored summary is cut at 1,200 characters, a reply cap of 300 tokens, and the prompt says so. `claude -p` has no output limit, so the cap is a sentence in the prompt plus truncation, and the dialog says "up to about".
- The call is `claude -p --model haiku --disable-slash-commands --strict-mcp-config --allowedTools "" --tools ""`, never `--bare`, with the prompt on standard input and no console window (`NO_WINDOW`). Tests replace `checkpoint_service.cli`; none starts `claude`.
- **Failure.** A failure (Claude not found, signed out, non-zero exit, timeout, empty answer) saves a `failed` checkpoint with a short reason and no position, so the same lines are tried again, and the run shows Failed with the reason. The same failure twice in a row adds no second row. Nothing retries on its own: Retry on the card goes back through the confirmation.
- **Plan usage.** A summary sends the new transcript lines to Claude through the user's own Claude Code login and counts against their plan usage. The confirmation and the Settings "Claude calls" card say so.

## Handover writer

The Ledger writes a handover when the user presses Write handover and confirms: goal, done, open decisions, next step and files touched. The code is `api/app/services/handover_service.py` (the job) and the same `api/app/infra/claude_cli.py` wrapper, called with `--model sonnet`.

- **Who can run it.** A session that is Your turn, Ended or Handed over. On a Handed over session the action reads Write handover again and the new handover becomes the latest one. The project folder comes from the transcript (`transcript.cwd`, then the live registry), so an Ended session works.
- **A note and a point.** The estimate and the run take an optional note and the point where the work stopped: a message, a checkpoint or the Started row (`api/app/services/handover_point.py`). The server reads the point's text (at most 4,000 characters of it) and adds it and the note to the prompt after the instructions, so the estimate counts them. A point already flagged or unknown is refused before anything runs.
- **The call and caps.** The whole transcript's user and assistant text (each message cut at 2,000 characters, the whole prompt at 60,000, so about 15,000 tokens, newest kept) plus the latest good checkpoint. The answer is cut at 8,000 characters, a reply cap of 2,000 tokens. Tests replace `handover_service.cli`; none starts `claude`.
- **Saved twice.** In the `handovers` table (the pointer is the file name) and as `handover-<title>-<session id start>.md` in Claude Code's project memory folder, `<projects dir>/<project folder name>/memory/`, with front matter, plus one line in that folder's `MEMORY.md` (other lines are kept, a file is listed once). A memory folder that cannot be written is logged and the row is saved with an empty pointer. Tests point the projects folder at a throwaway one.
- **Saved by the session itself.** The `save_handover` tool (see [MCP server](MCP-Server.md#the-tools)) stores a file the session wrote, with `source` `session` and no message count, because the turn that saves it is still running. It makes the follow-up the same way. No Claude run starts and `MEMORY.md` is not touched.
- **After the save.** `handover_service.run` calls `after_handover_saved(session_id, handover)` once and returns `{handover, follow_up}`. The hook (`follow_up_service.create_for_handover`) makes the handover's [follow-up](../../Glossary.md#follow-up), titled with the session's title, with no Claude call. It updates the follow-up instead when the session's own handover is still Waiting. The user's note goes on the follow-up and the point is flagged with it, in the same transaction; a point flagged by hand while Claude wrote keeps that flag, and the follow-up is made without it. It never raises: a failure returns `{error}` and the handover stays saved (`POST .../handover/follow-up` retries). `POST .../handover`, which saves a given text, makes the follow-up the same way (`follow_up_service.save_handover`). Both ways store the session's message count, read from the transcript file rather than the snapshot; it is null only when the file cannot be read. Handover files are unique per handover (`-2`, `-3` after the first).
- **Noticing a pickup.** `follow_up_service.pickup_loop` runs in the backend, started and stopped by `lifespan` in `main.py`. Every 5 seconds, in a worker thread, it reads the live list and passes it to `reconcile`; with nothing Waiting it does neither. It runs with no page open, and no read records a pickup, though a read may refresh the live list. A pass that raises is logged as ERROR `follow_up.pickup_failed` and the next one runs. `reconcile` looks at Waiting follow-ups only and records one `picked_up` step. Any kind is picked up by a new session, started after the last handover or flag, whose first prompt names `Ledger follow-up FU-<n>`, the older `Ledger issue #<n>` or the handover file name. The prompts of [`POST /api/follow-ups/{id}/prompt`](API-Routes.md#the-prompt-to-continue-a-follow-up) end with the first of these and stay inside the 600 characters the scanner keeps. A handover is also picked up when the session that wrote it takes a new message: its message count is above the one kept at the handover, a reopen or an undo, or, when that count is unknown, its transcript changed more than 60 seconds later. For a session that is open, that count is read from its transcript file, only when the file changed, so its pickup is seen within seconds. For a closed session the count, and always a transcript's update time, come from the snapshot, so that pickup is seen after the next rescan (ten minutes at most, or `POST /api/refresh`). A turn that is only running does not count. A handover the session saved itself is not picked up by that session until its count is filled: at the first pass of `reconcile` that sees the session idle (Your turn or Handed over) or gone from the live list, `reconcile` stores the message count of the file then, and only later messages count. A status that cannot be read counts as running, and a Reopen or Undo before that stores no count. A prompt or a hand link works meanwhile. A message sent between the end of the turn and that pass is missed, and the follow-up stays Waiting. A session found by its prompt is never found again for that follow-up, even after Undo, and the Ledger's own headless runs are excluded.
- **Handed over, Ended.** Handed over lasts while the handover is open (see Session status above). While a turn runs or a question waits the session shows Working or Needs you, and goes back to Handed over after that while the follow-up is still Waiting. A pickup makes the handover follow-up Done, and then the session is Your turn, or Ended when its process has exited. The handover stays readable.
- **Failure.** A failed run (the same reasons as a checkpoint) saves no handover and is stored in `handover_failures`, one row per session, until a run succeeds. The card shows "Handover could not be written" with the reason and Retry, which goes back through the confirmation.
- **Plan usage.** A handover sends up to 60,000 characters of the conversation to Sonnet through the user's own Claude Code login and counts against their plan usage, more than a checkpoint. The confirmation and the Settings card say so.

## Summarise missing notes

The progress report offers one batch action for the finished sessions (Ended or Handed over) in its range that have text and no good checkpoint. `report_summary_service` finds them (`missing_notes`: `{count, session_ids}`), adds up one combined estimate, and on a confirmed run summarises the 10 newest, one after another on one thread, through the registry's report key. One session failing never blocks the others, and the sessions that worked stay saved. Progress is `{done, total, failed: [{session_id, title, reason}]}`, where `done` counts every session tried. Retry failed ones sends the failed ids as `session_ids`. When every session failed the run is `failed` with the first reason. A Working session is never included.

### Headless runs are left out

The summariser's `claude -p` runs would otherwise appear as sessions. They run in `<data folder>/.ledger/summariser` (`api/app/core/headless.py`) with the environment variable `LEDGER_HEADLESS=1`. `claude_sessions.load_sessions` and the transcript scanner skip any session whose working folder is inside that folder, so they never reach Live, the Timeline, the lists or checkpointing. The relay, lineage and chime hooks exit at once when `LEDGER_HEADLESS` is set. See [Hooks](../services/Hooks.md).
