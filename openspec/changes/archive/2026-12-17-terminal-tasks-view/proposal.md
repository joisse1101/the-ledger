## Why

Change `terminal-tasks-tracking` shows how many background tasks a session has, but a person still cannot look inside one or stop one. In the CLI you can switch to a task, read what it is doing and end it. This change gives the browser Terminals page the same three actions, which completes slice 7 of issue 144.

## What changes

- A task picked from the task list opens a task view in place of the main conversation. It shows "Viewing <task>, a background task", the task's output, and a "Back to main" button.
- While a task is viewed the message box is hidden and a line says "Tasks report back to the main conversation. Go back to main to message Claude."
- A running or waiting task shows "End task". Pressing it sends a new `end_task` frame; the host calls the SDK's `stop_task`, and the task is shown as ended only when the SDK reports a terminal status.
- A failed task shows a cross, the word "Failed", and the error text the SDK gave.
- After the session ends the task view stays readable and offers no End task.
- A new read route returns one task's output. The host serves it from the task's own output file if a spike shows that file is useful while the task runs, and from the task's saved progress lines otherwise.
- The phone gets a "Tasks in this session" sheet that opens the same task view.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-terminal`: ADDED requirements only (task view, Back to main, End task, failed task, task output route, read-only after the session ends). No existing requirement is modified or removed.

## Impact

- Backend: `api/app/terminal_host/sessions.py` (progress lines per task, `end_task`, output read), `api/app/terminal_host/server.py` (`end_task` frame, `task_output` control op), `api/app/infra/terminal_host_client.py`, `api/app/services/terminal_service.py`, `api/app/routers/terminals.py`, `api/app/schemas/terminals.py`.
- Frontend: `web/src/api/terminalSocket.ts`, `web/src/api/types.ts`, `web/src/api/queries.ts`, `web/src/hooks/useTerminalSession.ts`, `web/src/components/terminals/` (task view, task bar actions, phone sheet).
- Wiki: `wiki/contributing/frontend/Terminals-Page.md`, `wiki/contributing/backend/API-Routes.md`.

Depends on: `terminal-session-end-resume` (the read-only ended state this change reuses), `terminal-tasks-tracking` (the per-session task list, its frames, the task bar and the list this change opens).

Unblocks: `terminal-missing-worktree` (its "Unfinished" tasks and its check for task-failed gaps), `terminal-list-tags-and-legend` (the task tick and cross in the legend).

Issue 144 slice covered: 7, second half.
