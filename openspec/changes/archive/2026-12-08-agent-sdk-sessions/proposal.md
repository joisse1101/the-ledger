# Proposal

## Why

The Terminals pages copy a terminal screen into the browser. On a phone, that means a tiny screen copy, a row of control keys and a text dialog. The user can't scroll the conversation normally, see a tool call's full output, or answer a prompt with a real button.

Resume has a second problem. It starts `claude --resume <id>` beside a copy of the session that may still be running in the user's own terminal. Two processes then write to one session, and their updates collide. The app only warns about this, and lets it happen.

Running each session through the Claude Agent SDK gives the page structured messages (text, tool calls, results, permission requests) instead of screen bytes. It also lets the Ledger own the one process that runs a session.

## What Changes

- **BREAKING:** The session host runs each portal session through the Agent SDK (`ClaudeSDKClient`) instead of a pseudo-terminal. `pywinpty`, the pty code and xterm.js go. There is no raw-terminal fallback.
- **BREAKING:** The terminal WebSocket carries JSON conversation events instead of terminal bytes. The page draws a conversation with:
  - a scrollable full history
  - expandable tool cards
  - permission cards with Allow, Deny and "Always allow"
  - a message box with a `/` command list taken from the SDK
  - a Stop button and a mode picker

  The ticket, Origin check, pairing and Remote mode gate stay as they are.
- **BREAKING:** The phone's extra-keys row, the "Send text to the terminal" dialog and swipe-to-scroll go, replaced by the message box and normal page scrolling.
- Permission requests from a portal session register with the app's pending prompts, the same store the relay hook uses. So they show in the Live list, can be answered from it, and follow auto-approve and the Remote mode gate, even without the relay hook installed.
- **BREAKING:** Only one process ever runs a session. Resume reuses the session's own id:
  - When the session already runs in the Ledger, Resume opens it.
  - When it runs in the user's own Claude Code CLI, Resume opens a dialog that guides the user to exit it there. The dialog notices when it has ended, then resumes it in the Ledger with the same id.
  - The Ledger never stops a process it did not start.
  - The "warn, then run both" confirmations for Resume and Continue are removed.
- Continue resumes the folder's most recent session by its id, under the same one-process rule. The folder-level Resume mode, which showed Claude's own session picker in the terminal, is removed: a picker needs a terminal.
- Manage Sessions gets an Actions column with a Resume icon per row. A row already in Terminals shows an open arrow, and a row whose folder is gone shows Resume disabled. On a phone, Resume stays limited to the sessions in the Terminals list (live, or ended in the last ten minutes).
- The fixed limit of four portal sessions becomes a PC-only setting, "Sessions running at once", from 1 to 10 with a default of 4. It counts only sessions running in the Ledger. Lowering it ends nothing.
- Non-goals for this change:
  - the git diff "Changes" tab and its route (a later change)
  - the desktop Split view, the collapsible desktop sidebar and the tablet drawer (a later change)
  - On wider screens this change shows the same single-column conversation as the phone.

## Capabilities

### New Capabilities

None. The conversation view replaces the terminal inside the existing `browser-terminal` capability.

### Modified Capabilities

- `browser-terminal`: portal sessions run through the Agent SDK and are shown as a conversation. Resume keeps one process per session and guides the user to exit a CLI copy first. Continue resumes by id. The picker Resume mode, the phone terminal keys, the text dialog, swipe scrolling and the two-process warnings are removed. The fixed limit of four becomes the configurable limit. Manage Sessions rows offer Resume.
- `dashboard-settings`: a new "Terminals" section holds the number of sessions that may run in the Ledger at once.
- `remote-session-control`: a portal session's permission requests and questions reach the pending prompts without the relay hook. Auto-approve is offered for portal sessions from the start.

## Impact

- **Backend:**
  - `api/app/terminal_host/` changes: `sessions.py` holds SDK clients, `pty_backend.py` is removed and `server.py` speaks JSON events.
  - `api/app/core/terminal_host.py`: the start modes and the constant limit change.
  - Also changing:
    - `api/app/infra/terminal_host_client.py`
    - `api/app/services/terminal_service.py`: resume, continue, and a "running elsewhere" check
    - `api/app/routers/terminals.py` and `api/app/routers/terminal_relay.py`
    - `api/app/domain/terminal_link.py`: the process-tree matching is no longer needed
  - The settings store and route gain the limit.
- **Frontend:**
  - `web/src/pages/TerminalViewPage.tsx` becomes the conversation view.
  - `web/src/api/terminalSocket.ts` changes to JSON events.
  - `web/src/components/terminals/TerminalTextDialog.tsx` is removed.
  - Also changing: `TerminalsPage.tsx`, the Manage Sessions page (Resume action and the transfer dialog), and the Settings page.
- **Dependencies:**
  - Adds `claude-agent-sdk` to `api/requirements.txt` and removes `pywinpty`.
  - Removes `@xterm/xterm` and `@xterm/addon-fit` from `web/package.json`.
  - Still needs the `claude` CLI on the PC.
- **Kept:** the guard hook (`api/app/terminal_guard.py`), tickets, device pairing, the Remote mode gate, and the relay hook for sessions outside the Ledger.
- **Docs:** `wiki/contributing/frontend/Terminals-Page.md`, `wiki/contributing/backend/Security.md` (terminal WebSocket), `wiki/contributing/backend/API-Routes.md`, `wiki/contributing/backend/Live-Sessions-And-Prompts.md` and the Settings page docs.
