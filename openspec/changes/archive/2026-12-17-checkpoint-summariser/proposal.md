## Why

Timeline cards show the latest checkpoint, but nothing writes one yet. This is change 6 of 9 for issue #147: the Ledger itself summarises each session's new transcript lines every hour, through the user's Claude Code login, and stores the result so the Timeline can show it.

## What Changes

- Add an hourly job (Settings: 1 h or 2 h) that, for each recent session with new transcript text since its last good checkpoint, asks Haiku for a short summary by running `claude -p --model haiku` as a subprocess, and saves it as a checkpoint.
- A failed run saves a failed checkpoint (the "summary failed" state). The Timeline's failed notice gets a Retry button wired to a new endpoint, `POST /api/sessions/{id}/checkpoints/retry`.
- Add the MCP tool `log_checkpoint`: a session adds its own note, to its own session only.
- Exclude the summariser's own headless runs from Live, the Timeline and checkpointing: they run in a dedicated folder under the data folder with the env marker `LEDGER_HEADLESS=1`, which the session scanner, the live registry reader and the hooks check.
- Add a Settings card control for the interval and document the plan-usage cost there and in the wiki.

## Capabilities

### New Capabilities
- `checkpoint-summariser`: the hourly summary job, its subprocess call, failure state, retry and exclusion of headless runs.

### Modified Capabilities
- `mcp-server`: a write tool, `log_checkpoint`, scoped to the calling session.
- `dashboard-settings`: the checkpoint interval setting.

## Impact

- API: `core/checkpoint_settings.py`, `core/headless.py`, `infra/claude_cli.py`, `services/checkpoint_service.py`, `checkpoint_loop.py`, settings store/service/router/schema, `routers/session_log.py`, `mcp/tools.py`, `repositories/claude_sessions.py`, `repositories/db/scanner.py`, `main.py`.
- Hooks: lineage/terminal, relay and chime scripts exit when `LEDGER_HEADLESS` is set.
- Web: Settings card, Retry on the Timeline failed notice.
- Docs: wiki pages and specs. Plan usage: each checkpoint sends the new lines to Claude and counts against the user's plan.
