# Proposal

## Why

The Terminals list tells you little about a session beyond its name and last line. The design (`TerminalsPhone.dc.html` and the rail rows of `Terminals.dc.html`) adds the model, a count of background tasks, and a clear mark for crashed sessions, and extends the "What the icons mean" legend to match. Without these tags a person cannot tell a session that runs three sub-agents from an idle one, or a crash from a normal end, without opening each one. This is slice 9 of issue 144 ("List pages": model and task-count tags per row, the legend and the rail).

## What changes

- The list route returns `model` and `task_count` on every row, beside the `changes` and `permission_mode` it already returns.
- Phone cards and the desktop/tablet rail rows show a model tag and a task-count tag ("3 tasks", "1 task"), next to the branch or worktree, the +/- counts, the permission mode and "Runs on the PC".
- A crashed session shows "Crashed" with a warning triangle and a Resume button; an ended one keeps "Ended, exit code 0" and Resume.
- The "What the icons mean" legend lists every indicator the cards use, in the design's order and wording: the five status shapes (filled dot, spinning ring, empty ring, square, triangle), branch or worktree, model, background tasks, a cross for a failed task, a tick for a finished task, +/- lines, the four mode names, and "Runs on the PC".
- The phone list shows the empty state "No terminals yet" and, when change 4's limit is reached, its limit banner in the design's position.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-terminal`: four existing requirements are modified (phone list grouping, phone card, phone legend, list route fields) and two are added (rail rows, phone empty state).

## Impact

- Backend: `api/app/terminal_host/sessions.py` (`Session.record`), `api/app/services/terminal_service.py` (`list_all_sessions`, `_terminal_row`), `api/app/schemas/terminals.py` (`session_row_json`).
- Frontend: `web/src/api/types.ts`, `web/src/lib/terminalRows.ts`, `web/src/components/terminals/` (`PhoneSessionList`, `IconLegend`, `StatusDot`, the rail row from change 1), `web/src/pages/TerminalsPage.tsx`, `web/src/components/icons.tsx`.
- Docs: `wiki/contributing/backend/API-Routes.md`, `wiki/contributing/frontend/Terminals-Page.md`.

Depends on: terminal-layout-shell (the rail), terminal-session-header (the `model` value), terminal-session-end-resume (the crashed state and `ended_by`), terminal-session-start-limit (the limit banner and the four mode names), terminal-tasks-tracking (the host's task list that `task_count` counts).

Unblocks: nothing; it is the last change of the plan.
