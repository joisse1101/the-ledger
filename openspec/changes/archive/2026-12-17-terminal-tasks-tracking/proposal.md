# Proposal: track a session's background tasks

## Why

In the CLI a user sees how many background tasks a session runs and what state each is in. The browser Terminals page shows none of this: `web/src/lib/conversation.ts` lists the four task message kinds as silent bookkeeping, and the session host (`api/app/terminal_host/`) forwards them without using them. The page cannot work the state out itself, because a viewer that reconnects replays only the current turn's events, so any task that started in an earlier turn would be missing. The task list therefore has to be kept by the host and sent to each viewer. This change covers issue 144 slice 1 (the host's per-session task list) and the first half of slice 7 (the bar and the list). Picking a task, its output and End task are in `terminal-tasks-view`.

## What Changes

- The terminal host keeps a task list per session. It adds a task on a task-started message, updates it from progress, notification and update messages, counts a task as ended on a terminal status from either of the last two, and names it from the sub-agent type of the tool call that started it.
- The list holds at most 20 tasks (a design choice). Finished tasks stay until the session ends, except that the oldest finished task makes room for a 21st.
- When a session ends, its running and waiting tasks are marked unfinished.
- The host sends the list as a new `tasks` frame: right after `status` when a viewer connects, and again on every change.
- The web page parses the frame and shows a bar above the conversation ("N background tasks" with a count per state, zero counts left out) that opens a read-only list: Main first, then the tasks in the order they started.
- Nothing existing is modified or removed; all requirements are added.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-terminal`: adds requirements for the host's task list, its limit and end-of-session marking, how a viewer receives it, and the bar and list in the session view. No existing requirement is modified.

## Impact

- Backend: `api/app/terminal_host/sessions.py` (task list, `tasks` frame), `api/app/terminal_host/tasks.py` (new, the pure bookkeeping), `api/app/core/terminal_host.py` (the 20-task constant). The relay in `api/app/services/terminal_service.py` passes host frames through unchanged, so it needs no change; a test proves that.
- Frontend: `web/src/api/types.ts`, `web/src/api/terminalSocket.ts`, `web/src/hooks/useTerminalSession.ts`, a new `web/src/components/terminals/TaskBar.tsx`, and `web/src/pages/TerminalViewPage.tsx`.
- Docs: `wiki/contributing/frontend/Terminals-Page.md`, `wiki/contributing/backend/API-Routes.md`, `wiki/User-Guide/Terminals.md`.
- No new dependency, route or setting. `HOST_PROTOCOL` stays at 2 because a new frame is additive and the page ignores frames it does not know.

Depends on: `terminal-layout-shell`, `terminal-session-header`, `terminal-session-end-resume` (the ended state the "Unfinished" marks sit in), `terminal-session-start-limit`. Of these, only the end-resume change is needed by the code; the others only fix where the bar sits in the page.

Unblocks: `terminal-tasks-view` (picks a task from this list and ends it), `terminal-list-tags-and-legend` (task counts per row), `terminal-missing-worktree` (tasks shown as Unfinished).

Issue 144 slices covered: 1 (task list) and 7 (first half).
