## Why

Today a message typed in the browser Terminals page is "sent" the moment the browser writes it to the socket. If the connection drops at that moment the message is lost and the page still shows it as sent. Permission prompts have a similar gap: while the PC cannot be reached the card disappears or its buttons look usable but cannot work. Issue 144 (slice 6, second half) asks for honest delivery states, and the permission card in `FlowTerminal.dc.html` has details the code does not match yet.

## What changes

- The session host acknowledges every `send` frame it accepts, and reports one it could not pass to Claude. A message carries an id so a retry cannot be delivered twice.
- A message with no acknowledgement shows "Not sent. The connection dropped." with "Try again" and "Copy text". The draft in the message box is never cleared by a failed send.
- While the PC cannot be reached, permission buttons stay on screen but are disabled, with the line "Reconnect to answer".
- The permission card is restyled as the one raised card in the feed (warning-coloured border). Deny comes first and Allow second on every size, and "Always allow" stays a quiet link. "Answered elsewhere" is kept as it works today.
- Slice 6 of the issue also lists connection states, "Reconnecting...", and the 200-message window. Those belong to `terminal-connection-recovery`, not to this change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-terminal`: one requirement modified (the permission card); three added (acknowledged delivery, the not-sent state, permission answers while offline).

## Impact

- Backend: `api/app/terminal_host/server.py` (inbound frame parsing, acknowledgement frame, duplicate suppression), `api/app/terminal_host/sessions.py` only if the acknowledgement needs a hook, tests in `api/tests/test_terminal_host_server.py` and `api/tests/test_terminal_websocket.py`.
- Frontend: `web/src/api/types.ts`, `web/src/api/terminalSocket.ts`, `web/src/hooks/useTerminalSession.ts`, `web/src/components/terminals/MessageBox.tsx`, `ConversationEntry`, `PromptDock.tsx` and its CSS, with tests.
- Docs: `wiki/contributing/backend/API-Routes.md`, `wiki/contributing/backend/Security.md`, `wiki/contributing/frontend/Api-Layer.md`, `wiki/contributing/frontend/Terminals-Page.md`.
- The socket stays backward compatible: `id` on `send` is optional and new frames are ignored by an older page.

## Depends on / Unblocks

Depends on: `terminal-connection-recovery` (it provides the offline and reconnecting state this change reacts to) and `terminal-session-end-resume` (it replaces the message box when the session has ended, so "Not sent" only concerns a running session).

Unblocks: nothing directly; `terminal-changes-api` and later changes do not need it.

Issue 144 slices covered: 6 (second half: "Not sent", Try again, Copy text) and the permission-card details in "Smaller differences to settle".
