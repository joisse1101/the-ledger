# Proposal

## Why

Change `add-backend-logging` gives the backend one logging pipeline, but the 44 call sites in 20 modules that already
exist still write free-form messages (`file_drop op=upload name=%s`) under three logger-naming styles, so nothing
can be searched by event or field. Six services that change state log nothing at all: session delete, project delete,
answering a prompt, auto-approve, Remote mode and the snapshot rescan. Until each area emits named events with
attributes, the new request ID leads you to a request but not to what that request did.

This change depends on `add-backend-logging`, which is built and archived (its requirements are now
`openspec/specs/backend-logging/spec.md`). These artifacts were first written against its plan and were revised
against its final code with `/opsx:update` on 2026-12-09.

## What Changes

- Set one convention for events: a logger named by module (`logging.getLogger(__name__)`), an event named
  `<area>.<action>`, a `result` attribute for the outcome, and attributes limited to IDs, counts, sizes, durations
  (named `duration_ms`) and error types.
- Rename the three loggers that `add-backend-logging` named with string literals (`main.py`, `routers/errors.py`,
  `core/request_log.py`) to `__name__`, so the convention has no exceptions.
- Convert every existing call site to the event helper, area by area: files, devices, terminals (the backend side,
  the session host and the git worktree helper), MCP keys and the MCP tool calls, settings and the widget, live
  prompts and auto-approve, Remote mode, and sessions, projects and the snapshot.
- Add the events that are missing: session delete and open-repo, project delete, prompt answer, auto-approve switch,
  Remote mode on and off, rescan, download-link issue, MCP tool calls and refused file-drop tickets.
- **BREAKING** (log text only): stop logging the device pairing short code. It is the code a person compares across
  two screens, so it is treated as a credential. The pairing request keeps its ID.
- Add a guard test that fails when a module under `api/app/` names a logger with a string literal or logs through a
  bare `log.info(...)` style call instead of the event helper.
- Document each area's events in `wiki/contributing/backend/Logging.md` and in the area's own wiki page.

Out of scope: read-only routes (the access line from change 1 already records them), the frontend, the scheduled
backup script's own log, and any log viewer.

## Capabilities

### New Capabilities
- `backend-log-events`: which backend operations leave a named log event, what each event carries, and what no event
  may carry, area by area.

### Modified Capabilities

None. `file-drop` already forbids writing download links to logs, and this change keeps that.

## Impact

- About 30 modules under `api/app/services/`, `repositories/`, `infra/`, `domain/`, `routers/`, `mcp/` and
  `terminal_host/` change their logging calls only; no behavior, route or response changes.
- Tests: new assertions per area through a small shared test helper, one guard test, and edits to the existing
  tests that read old message text.
- Docs: `wiki/contributing/backend/Logging.md` gains the event catalog; the area pages for file drop, device pairing, terminals,
  MCP, settings, live prompts and Remote mode gain a line each.
- No new dependencies and no data changes.
