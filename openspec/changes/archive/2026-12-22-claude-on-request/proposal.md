## Why

Issue #165 (section 4): two background timers spend the user's Claude plan without being asked (hourly checkpoint summaries, and a handover after a quiet spell). The user wants every Claude call to start only with a button press, after seeing which model runs, about how many tokens it sends and what the reply is capped at. This change is applied after `remove-terminals-and-pairing` and `session-and-issue-statuses`.

## What Changes

- **BREAKING** Delete the two timers (`checkpoint_loop.py`, `handover_loop.py`), their start in `main.py`, `core/checkpoint_settings.py`, `core/handover_settings.py`, the `checkpoints.interval_hours` and `handover.after_minutes` settings, and the two timer controls on Settings. Nothing in the backend calls Claude on its own after this (the only place that starts `claude` is `infra/claude_cli.py`; the widget, the MCP tools and the hooks never call it).
- **BREAKING** Replace `POST /api/sessions/{id}/checkpoints/retry` and `.../handover/retry` (which ran Claude at once) with an estimate route and a run route per action. A run needs `{confirmed: true}`.
- Add **Summarise** (Haiku) and **Write handover** (Sonnet) on the Timeline card, each behind a confirmation showing a plan-usage warning, the model, about how many tokens go in (characters / 4, worked out from the same prompt, no Claude call) and the reply cap. Tokens only, never dollars. Retry goes back through the confirmation.
- Add **Summarise missing notes** to the progress report with one combined estimate, one confirmation, per-session results and "Retry failed ones".
- Both actions run on the PC the Ledger runs on only (server refusal plus visible text on other devices). Availability follows the session status: on for Your turn, Ended and Handed over ("Write handover again"); off with a reason on Working and Working in background ("A turn is running. Wait until it ends.") and Needs you ("Answer the question first.").
- A run is tracked on the server (202, in-flight state on the card) so "You can leave this page" is true and a reload still shows Running.
- Write handover works on Ended sessions too (folder read from the transcript, not the live registry).
- Settings shows one information-only "Claude calls" card, no controls.
- Leave a seam for `handover-issue-and-trace`: one `after_handover_saved` hook, a response shape that already has an `issue` field, and an optional extra line in the confirmation.
- Not in scope: the "Resume: <title>" issue and its dialog line, "Used about N tokens" (not readable from `claude -p`), Copy resume prompt, the status model itself.

## Capabilities

### New Capabilities
- `claude-on-request`: the shared rule for every Claude call: never on a timer, estimate and confirmation first, PC only, availability by status, in-flight tracking, no MCP tool.

### Modified Capabilities
- `checkpoint-summariser`: summaries are written on request instead of hourly; failure and retry go through the confirmation; the plan-usage statement moves to the confirmation and the Settings card.
- `handover-writer`: handovers are written on request (also for Ended sessions) instead of after a quiet spell; failure and retry reworked.
- `dashboard-settings`: the checkpoint interval and handover minutes settings are removed; the Claude calls card is added.
- `web-dashboard`: Timeline card actions replace the handover Retry requirement; the progress report gets Summarise missing notes.
- `mcp-server`: states that no tool starts a Claude run.

## Impact

- API: delete `checkpoint_loop.py`, `handover_loop.py`, `core/checkpoint_settings.py`, `core/handover_settings.py` and their tests; edit `main.py`, `services/checkpoint_service.py`, `services/handover_service.py`, `services/settings_service.py`, `repositories/settings_store.py`, `routers/settings.py`, `routers/session_log.py`, `schemas/settings.py`, `domain/timeline.py` (card fields), `core/headless.py` docstring; add a Claude-run service (estimate, in-flight state), a report summary service and routes.
- Web: `SettingsPage.tsx` (two cards out, one in), `api/queries.ts`, `api/types.ts`, `TimelineCard.tsx`, `TimelineView.tsx`, `ReportView.tsx`, a shared `ClaudeRunDialog`, tests.
- No new dependencies. No schema change in `history.db` (reuses `handover_failures`; in-flight state is in memory).
- Order: after changes 1 and 2 (shared files: `SettingsPage.tsx`, `TimelineCard.tsx`, `handover_service.py`, `domain/timeline.py`).

Wiki pages:
- modified `wiki/contributing/backend/Live-Sessions-And-Prompts.md`
- modified `wiki/contributing/backend/API-Routes.md`
- modified `wiki/contributing/backend/Security.md`
- modified `wiki/contributing/backend/MCP-Server.md`
- modified `wiki/contributing/backend/Logging.md`
- modified `wiki/contributing/frontend/Sessions-Page.md`
- modified the user guide pages for the Timeline, the progress report and Settings (found through `wiki/Home.md` at apply time)
