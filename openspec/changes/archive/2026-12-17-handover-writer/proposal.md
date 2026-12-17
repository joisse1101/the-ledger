## Why

Sessions that sit in Your turn for a long time carry a big, stale context. This is change 7 of 9 for issue #147: the Ledger writes a handover note for such a session, makes it Handed over, and lets the user start a fresh, small session from that note instead of resuming the big one.

## What Changes

- After a session has been Your turn for N minutes (Settings: `handover.after_minutes`, 20 by default) with nothing running, the Ledger runs `claude -p --model sonnet` through the existing wrapper and gets a handover: goal, done, open decisions, next step, files touched.
- The handover is saved in the handovers table and as a file in Claude Code's project memory folder `~/.claude/projects/<folder>/memory/`, with a line in that folder's `MEMORY.md`.
- A session with a current handover has the status `handed-over` in `/api/live`, the Timeline and the transcripts list. A handover stops counting when the session changes after it.
- A failed handover shows the "Handover could not be written" state on the card with a Retry button (`POST /api/sessions/{id}/handover/retry`, local only). The timer does not retry by itself.
- Add "Resume from handover" on cards with a handover: `POST /api/sessions/{id}/resume-from-handover` starts a fresh portal session in the same folder (so the same branch), guarded by the folder's start target, and sends it the handover as its first message. Local only, CSRF required; remote devices get 403 and no button.
- Add the Settings card control for the minutes and state the plan-usage cost there and in the wiki.
- Fix: the MCP `list_sessions` tool returns the same typed `status`, `status_label` and `quiet_minutes` as `/api/transcripts`.

## Capabilities

### New Capabilities
- `handover-writer`: the timer, the Sonnet call, memory file, failure state, retry and resume from handover.

### Modified Capabilities
- `session-status`: `handed-over` is set in the live list, and its lifetime.
- `dashboard-settings`: the handover minutes setting.
- `web-dashboard`: Retry on the failed handover, Resume from handover button.

## Impact

- API: `core/handover_settings.py`, `services/handover_service.py`, `handover_loop.py`, `services/terminal_service.py`, `routers/session_log.py`, settings store/service/router/schema, `domain/live_snapshot.py`, `domain/session_status.py`, `domain/timeline.py`, `repositories/session_log_store.py`, `repositories/db/connection.py` (new table `handover_failures`), `deps.py`, `main.py`, `mcp/tools.py`.
- Web: Settings card, Timeline card.
- Docs: wiki pages and specs. Plan usage: each handover sends the whole transcript text (capped) to Claude Sonnet and counts against the user's plan.
