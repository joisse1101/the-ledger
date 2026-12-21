## Why

Issue 144 (slice 3, plus Crashed from slice 2 and `ended_by` from slice 1) asks that a terminal session never offers a Stop button, can only be closed by "End session", and that an ended or crashed session is clearly shown and easy to resume. Today the page shows a Stop button while Claude works, a plain "The session ended" notice and a disabled message box, and it cannot tell a session the user ended from one that crashed.

## What Changes

- **BREAKING (page and socket):** the Stop button and the `interrupt` socket frame are removed. A turn ends only through "End session". The host keeps its interrupt step inside session shutdown.
- A quiet "End session" button in the session's status row opens the "End this session?" dialog (a bottom sheet on a phone). The session then stays open as Ended.
- The status word set becomes Waiting for you, Working, Idle, Ended, Crashed, each with its own dot shape (a triangle for Crashed).
- The session host records `ended_by` (`user` or `crash`) and, for a crash, the tool that was running. Both travel in the session record, the status frame and the exit frame.
- An ended session replaces its message box with a Resume bar ("Resume", plus "Open in Manage Sessions" on wide screens). A crashed session shows "This session crashed", the exit code and tool, and "Show the last error" when a tool was running.
- Rail rows of ended sessions show a quiet Resume.
- The remote-session-control scenario "Stopped while waiting" is reworded to ending the session.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-terminal`: REMOVED "The user can stop the current turn". MODIFIED "A viewer can end a portal session", "A session that dies mid-turn ends cleanly", "The user sends messages from a message box", "A listed session can be resumed in the portal". ADDED: status words and dot shapes, `ended_by` record, ended and crashed screens.
- `remote-session-control`: MODIFIED "A portal session's prompt waits until answered" (no Stop; ending the session withdraws the prompt).

## Impact

- Backend: `api/app/terminal_host/sessions.py` (record, status frame, crash tool, drop `Session.interrupt`), `server.py` (exit frame, drop the `interrupt` inbound frame), `api/app/routers/terminals.py` relay, tests under `api/tests/`.
- Frontend: `web/src/api/types.ts`, `terminalSocket.ts`, `useTerminalSession.ts`, `TerminalViewPage.tsx`, `SessionDock.tsx`, `StatusDot.tsx`, `terminalRows.ts`, the rail and phone list rows, their tests.
- Docs: `wiki/contributing/frontend/Terminals-Page.md`, `wiki/contributing/backend/API-Routes.md`, `wiki/contributing/backend/Security.md`, `wiki/contributing/backend/Logging.md`, `wiki/contributing/frontend/Api-Layer.md`.

Depends on: terminal-layout-shell (the rail rows and the page shell), terminal-session-header (the header row where "Ended 14:32, exit code 0" and the model/worktree chips sit).
Unblocks: terminal-session-start-limit (Resume and the limit), terminal-missing-worktree (read-only ended state), terminal-tasks-tracking (tasks show "Unfinished" when the session ends).
