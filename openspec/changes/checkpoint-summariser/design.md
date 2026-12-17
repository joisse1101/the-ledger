## Context

Changes 1 and 2 give a typed status and a `checkpoints` table (`session_log_store`). The Quiet setting is the template for a new setting. The brief fixes the model call and the exclusion approach.

## Decisions

**Subprocess wrapper.** `infra/claude_cli.py` runs `[claude, -p, --model, haiku, --disable-slash-commands, --strict-mcp-config, --allowedTools, "", --tools, ""]` with `creationflags=NO_WINDOW`, the prompt on stdin, `cwd` the headless folder, env plus `LEDGER_HEADLESS=1`, a 120 s timeout. `run` and `which` are injected so tests use a fake; no test runs `claude`. Failures raise `ClaudeRunFailed` with a short, user-readable reason (never transcript text).

**Headless folder.** `core/headless.py`: `<data folder>/.ledger/summariser`, `is_headless_cwd(path)`. `claude_sessions.load_sessions` drops registry entries and `scanner.scan_transcripts` drops transcripts whose cwd is inside it. The hooks exit on `$env:LEDGER_HEADLESS`.

**Which sessions.** Transcripts updated in the last 24 h (so the first run never summarises all history), at most 10 per run, newest first. The cursor is the `through_line` of the session's latest `ok` checkpoint (a session's own note has none and is ignored). New lines are read from that line on, parsed with the existing message parser (user and assistant text, each text capped), and the prompt is capped at 30,000 characters keeping the newest. No new text means no call and no row.

**Failure.** A failed row is stored with a reason and no cursor, so the same lines are retried by the next run. If the latest row is already failed with the same reason no row is added, so a signed-out Claude does not add a row every hour. The Timeline already shows the latest failed row.

**Scheduler.** `checkpoint_loop.py` ticks every minute inside the lifespan and runs the job when the interval has passed since the last run (first run one interval after start, so starting the app never spends plan usage at once). One lock keeps a run and a Retry from overlapping. The run goes through `asyncio.to_thread`.

**Retry.** `POST /api/sessions/{id}/checkpoints/retry`, local only. Runs one session now, returns the checkpoint (ok or failed). When there is no new text it answers 409 "Nothing new to summarise".

**log_checkpoint scoping.** MCP carries no session identity, so scope is enforced as far as the transport allows: local callers only (a remote key never writes), the session must be live, and if `X-Ledger-Session` is sent it must equal `session_id`. Recorded as a deviation: a local client that sends a wrong id without the header is not detected. The tool description tells a session to pass its own id.

**Setting.** `checkpoints.interval_hours` in the settings file (`checkpoint_interval_hours`), 1 or 2, default 1, following Quiet through store, service, router and schema. The Settings card uses a two-option button selector that saves on click, with the usage note.

## Risks

Plan usage: each checkpoint sends new lines to Claude. Mitigated by the 24 h window, 10-session cap and 30,000-character cap, and stated in the UI and wiki.
