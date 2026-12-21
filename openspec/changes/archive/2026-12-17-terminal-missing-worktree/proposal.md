## Why

A session can outlive the folder it works in: the user deletes a worktree, or runs `git worktree remove`, while Claude Code still has it open. Today the page shows a normal session that silently cannot work, and Resume of an ended one is only refused with a one-line message. The redesign (issue slice 8) gives this case its own read-only view with one clear way forward: start fresh in the project folder.

## What changes

- The terminal host works out, from the session's folder, whether it still exists. It checks when a viewer connects, on each host heartbeat while the session runs, and when it exits. The result is a new `folder_missing` field on the session record and the status frame.
- A session whose folder is missing becomes read-only: the host refuses `send`, `set_mode` and `end_task` input for it, and its background tasks show "Unfinished". It keeps running until the user ends it, as in the design, so End session still works.
- The page shows the "Worktree missing" chip (or "Folder missing" when the session was not in a worktree), the "The folder this session worked in was removed" panel, and replaces the message box. The Changes tab shows "Files unavailable".
- New route `POST /api/terminals/{id}/start-fresh` opens a new empty session in the project folder that contains the missing folder. The old conversation stays, read-only.
- Starting a session in a folder that no longer exists is refused with "That folder no longer exists" before anything is launched.
- Check, and close if needed, the "task failed" wiring left by the tasks changes.

No existing requirement is modified or removed. Resume stays disabled for a session whose folder is gone, as the existing "Folder is gone" scenario says; the session is opened read-only instead.

Covers issue 144 slice 8 (missing worktree; the task-failed state check).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-terminal`: ADDED requirements only (missing-folder detection and read-only state, the missing-worktree view, Start fresh, refused start in a missing folder, task-failed state check).

## Impact

- `api/app/terminal_host/sessions.py`, `server.py`: folder check, `folder_missing` on record and status frame, refused input.
- `api/app/services/terminal_service.py`, `api/app/routers/terminals.py`, `api/app/schemas/terminals.py`: `start_fresh`, the start-in-missing-folder refusal, the new route.
- `web/src/api/types.ts`, `terminalSocket.ts`, `web/src/pages/TerminalViewPage.tsx`, `web/src/components/terminals/` (a new missing-folder panel), the Changes tab and the tasks list.
- `wiki/contributing/frontend/Terminals-Page.md`, `wiki/contributing/backend/Live-Sessions-And-Prompts.md`, `wiki/contributing/backend/API-Routes.md`.

## Depends on / Unblocks

Depends on: terminal-session-header (worktree flag, chips), terminal-session-end-resume (ended view, Resume bar, `ended_by`), terminal-session-start-limit (start refusal sentence, limit state), terminal-tasks-tracking and terminal-tasks-view (task list, Unfinished, failed state), terminal-connection-recovery (host heartbeat), terminal-message-delivery (send acknowledgement), terminal-changes-api and terminal-changes-tab ("Files unavailable" result and tab).

Unblocks: terminal-list-tags-and-legend (it may show the missing state in a row).
