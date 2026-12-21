# Proposal

## Why

The Live list and the desktop widget show rows that are not someone's running session. They list every file in Claude Code's session registry (`~/.claude/sessions/`), whether or not its process still runs. They also list each file as its own row, so one conversation held by two processes appears twice, and empty "spare" workers that Claude Code's background service keeps warm appear as sessions. Background sessions (run by that service, with no window) look the same as terminal sessions, so they read as leaks.

## What Changes

- The Live list and widget drop a registry file whose process is no longer running, checked on every refresh, so a session leaves both when it ends even if Claude Code left its file behind.
- Rows that share one session id merge into one row, taken from the most recently updated process.
- Spare workers (registry marks them `spare`) are not listed.
- Background sessions stay listed and are marked with a small "bg" pill, on the web Live page and in the widget.
- The widget receives each session's `kind`, which the backend already sends, so it can draw the pill.
- Terminal shutdown, ending duplicate or orphan processes, and stopping sessions held by Claude Code's background service are not changed.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `web-dashboard`: the Live sessions list shows only running, de-duplicated, non-spare sessions and marks background sessions with a "bg" pill.
- `desktop-widget`: the widget's session list follows the same rules and shows the "bg" pill on background rows.

## Impact

- Backend: `api/app/repositories/claude_sessions.py` (liveness check, merge, spare filter) and its tests. `api/app/domain/live_snapshot.py` already passes `kind` through.
- Widget: `LiveSession` type, row rendering and styles under `widget/src/`, plus tests.
- Web: the Live list in `web/src/` and its tests.
- Docs: `wiki/contributing/backend/Live-Sessions-And-Prompts.md`, the widget page and the sessions page, checked with `python scripts/check_docs.py`.
- No API shape change: `kind` is already in the payload and only the widget's type gains it.
