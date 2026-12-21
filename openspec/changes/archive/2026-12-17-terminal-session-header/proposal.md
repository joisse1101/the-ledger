## Why

In the Claude Code command line a person can see which folder, worktree and model a session uses. The browser session page shows none of them: its header holds only the name, the connection state and the permission mode, and the quick-reply row exists only on a phone. Issue 144 asks for the header and quick replies of the new Terminals design. This change covers the model and worktree part of slice 1 and the header part of slice 2 (without the Crashed state, which belongs to `terminal-session-end-resume`).

## What changes

- The session host learns the session's model from the SDK and sends it, together with a worktree name, on the session record and on the `status` frame. The model is unknown until the first init message or reply, and the page then shows nothing for it.
- The session page header, under the session name, shows the branch and start time, a Model chip, a Worktree chip ("Project folder" when the session runs in the project itself) and the folder path.
- The phone header shows `worktree · model` under the name, and a new info button opens a "Session details" sheet with the rest (folder, worktree, branch, model, permission mode, where it runs).
- The phone strip under the header shows two session pills, always including the open one, and a "…" pill for the others.
- The "Quick replies" row shows on every screen size, and only while the session is Idle. Today it shows on phones only and is merely disabled when the message box is.
- Frontend types and socket parsing read the two new fields.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-terminal`: the session list requirement gains the model and worktree fields; the narrow session header, the "Your terminals" strip and the "Quick replies" row are rewritten; new requirements add the wide-screen header and the "Session details" sheet.

## Impact

- Backend: `api/app/terminal_host/sessions.py` (session fields, record, status frame, init and reply handling), `api/app/terminal_host/server.py` (target parsing), `api/app/services/terminal_service.py` (the start mapping), `api/app/domain/start_targets.py` (worktree name), `api/app/schemas/terminals.py`, and tests in `api/tests/`.
- Frontend: `web/src/api/types.ts`, `web/src/api/terminalSocket.ts`, `web/src/hooks/useTerminalSession.ts`, `web/src/pages/TerminalViewPage.tsx`, `web/src/components/terminals/` (`SessionStrip`, `MessageBox`, new header and details sheet components) and their tests.
- Docs: `wiki/contributing/frontend/Terminals-Page.md`, `wiki/contributing/backend/Live-Sessions-And-Prompts.md`, `wiki/User-Guide/Terminals.md`.
- No new route and no new dependency.

## Depends on / Unblocks

Depends on: `terminal-layout-shell` (the session page sits in the new shell; this change fills its header).

Unblocks: `terminal-session-end-resume` (builds on the header and status row), `terminal-list-tags-and-legend` (reads `model` from the list rows), `terminal-missing-worktree`.
