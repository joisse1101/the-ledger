## Why

The Ledger passes through the raw `status` word Claude Code writes in its session registry (`busy`, `idle`, `shell`, `waiting`). Only `busy` and `idle` were ever handled, so the widget paints `shell` and `waiting` rows red as errors, the Terminals page shows them as idle, and the Live list prints the raw word. A session whose turn ended while a background shell still works looks broken. Issue #147 defines one typed status set computed in the API; this change is the first of nine and blocks the Timeline views and Terminals (#144).

## What Changes

- Add a typed `SessionStatus` set computed in the API: `working`, `working-in-background`, `needs-you`, `your-turn`, `handed-over`, `ended`, `unknown`. No free-form string reaches a client; an unknown registry value is `unknown` with its raw text carried separately and drawn neutral.
- Parse the registry's `waitingFor` and expose a label for `needs-you` ("Needs permission", "Has a question", else the text as is).
- Add a **Quiet** modifier (not a status) for `working` and `working-in-background`: no change in the session transcript or any of its subagent transcripts for the Quiet threshold. Exposed as a field that counts up ("Quiet for 32 min"), amber, never red.
- Add a Settings value for the Quiet threshold (minutes, default 30).
- `/api/live` gains `status` (the typed value), `status_label`, `status_raw`, `waiting_for` and `quiet_minutes`. **BREAKING** for clients: `status` no longer carries the raw registry word; the widget, the Live list, `terminalRows.ts` and the MCP `list_live_sessions` tool move to the shared set in this change.
- Reserve `handed-over` in the enum and the precedence now; a later change (handover-writer) fills it in.
- Widget rows, the Live list and the Terminals rows draw each status with the icon and tint of `SessionStatuses.html`; nothing is red.

## Capabilities

### New Capabilities
- `session-status`: the status set, detection, precedence, Quiet modifier and how each surface shows it.

### Modified Capabilities
- `desktop-widget`: row tints and icons follow the shared status set instead of raw registry words.
- `dashboard-settings`: a Quiet threshold setting.
- `mcp-server`: `list_live_sessions` returns the typed status fields.

## Impact

- API: `api/app/repositories/claude_sessions.py`, `api/app/domain/live_snapshot.py`, a new status domain module, `api/app/core/` settings validation, `settings_store.py`, `settings_service.py`, `routers/settings.py`, `schemas/settings.py`, `api/app/mcp/tools.py`.
- Web: `api/types.ts`, `LiveList.tsx`, `terminalRows.ts`, other readers of `LiveSession.status`, Settings page and its query hook.
- Widget: `shared/types.ts`, `renderer/view.ts`, styles.
- Docs: wiki pages for the API routes, live sessions, widget, settings, MCP.
