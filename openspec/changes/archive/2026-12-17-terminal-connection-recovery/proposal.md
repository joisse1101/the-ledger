# Proposal

## Why

When a phone or tablet loses its link to the PC, today's page either shows nothing wrong or shows "Disconnected" with a manual Reconnect button. The person cannot tell whether Claude is still working, whether the PC is asleep, or whether the page will recover by itself. Because an idle session sends no events, the page also has no way to notice a silent link that died without closing. This change makes a lost link visible, recovers it by itself, and says when the page is caught up again. It covers slice 6 (first half: the connection states and the long-conversation window) of issue 144.

## What Changes

- The session host sends a small `heartbeat` frame to every attached viewer at a fixed interval, so silence on the socket means a problem and not an idle session.
- The page tracks the time of the last frame it received. After 5 seconds with no frame it shows "Reconnecting..." and starts trying to reconnect.
- After 60 seconds it shows "Can't reach this PC", the "Last seen HH:MM" time, an "Offline" status word and a "Retry" button. It keeps retrying every 15 seconds, and "Retry" tries at once.
- When the link returns the page shows "Reconnected. Caught up." briefly, then removes it.
- A conversation with more than 200 messages shows "Showing the last 200 messages" with a "Load earlier" button at the top. The 200 figure is checked against the code: the history route's limit and the page's first page are both 200.
- A link that the server ended on purpose (a revoked device, Remote mode turned off, an ended session) is not retried; it keeps today's "Disconnected" notice.
- **MODIFIED** requirement "Opening a portal session SHALL show its most recent 200 conversation entries ..." gains the note and the button.

Out of scope here, owned by change `terminal-message-delivery`: the "Not sent" message state, "Reconnect to answer" on permission buttons, and any change to how Send behaves while offline.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-terminal`: adds the heartbeat, the reconnecting and unreachable states, the automatic retry and the caught-up notice; changes the history requirement to add the window note and the "Load earlier" button.

## Impact

- Backend: `api/app/terminal_host/server.py` (heartbeat in the output pump); tests in `api/tests/test_terminal_host_server.py` and `api/tests/test_terminal_websocket.py`. The relay in `api/app/routers/terminal_relay.py` already passes frames through unchanged.
- Frontend: `web/src/api/terminalSocket.ts` and `web/src/api/types.ts` (new frame), `web/src/hooks/useTerminalSession.ts` (link state, timers, automatic reconnect), `web/src/pages/TerminalViewPage.tsx` (the bar and the unreachable panel), `web/src/components/terminals/ConversationView.tsx` and `web/src/hooks/useSessionHistory.ts` (window note, "Load earlier"), and a new `web/src/components/terminals/ConnectionBar.tsx`.
- Docs: `wiki/contributing/frontend/Terminals-Page.md`, `wiki/contributing/backend/Live-Sessions-And-Prompts.md`.

Depends on: `terminal-layout-shell`, `terminal-session-header`, `terminal-session-end-resume` (the status row and the Ended state that the connection text lives beside), `terminal-session-start-limit`, `terminal-tasks-tracking`, `terminal-tasks-view` (all merged earlier in the order; only the status row and the ended state are actually used).

Unblocks: `terminal-message-delivery` (it needs the connection state to disable permission buttons and to mark a message "Not sent").
