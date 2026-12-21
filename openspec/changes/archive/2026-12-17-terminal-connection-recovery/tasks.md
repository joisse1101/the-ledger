# Tasks

Apply one group at a time. Each group ends with its tests passing; run one test suite at a time.

## 1. Verify what is unconfirmed

- [x] 1.1 Read `api/app/terminal_host/server.py` `_pump_output` and `api/app/routers/terminal_relay.py` and confirm with a fake host (`api/tests/terminal_host_fakes.py`) that a frame the host sends reaches the browser socket unchanged while the session is idle. Note the result in the pull request description.
- [x] 1.2 Confirm `message_service.HISTORY_LIMIT` (200) equals `HISTORY_PAGE_SIZE` in `web/src/hooks/useSessionHistory.ts`, and that the history route's `next_before` is null when no earlier entries exist. Both read from code only; no real session needed.
- [x] 1.3 On a phone through the gateway with Remote mode on, turn Wi-Fi off and on during an open session and note how long the browser keeps the socket "open" and whether the server banner and the new states appear together. The result tunes the constants in `design.md` only if it contradicts them.

## 2. Heartbeat on the host

- [x] 2.1 In `api/app/terminal_host/server.py` add `HEARTBEAT_INTERVAL_S = 2` and change `_pump_output` to wait on `viewer.queue.get()` with that timeout and send `{"type": "heartbeat"}` on a timeout, keeping the exit handling.
- [x] 2.2 Add tests to `api/tests/test_terminal_host_server.py`: an idle viewer receives at least two heartbeats in a shortened interval (patch the constant), a viewer receiving events gets none, and an `ExitEvent` still ends the pump.
- [x] 2.3 Add a test to `api/tests/test_terminal_websocket.py` that a heartbeat from a fake host reaches the browser socket unchanged.
- [x] 2.4 Update the frame list in `wiki/contributing/backend/Live-Sessions-And-Prompts.md` with the heartbeat frame and its interval.

## 3. Frame type and link state in the page

- [x] 3.1 Add `{ type: "heartbeat" }` to `TerminalFrame` in `web/src/api/types.ts` and a `heartbeat` case in `parseTerminalFrame` in `web/src/api/terminalSocket.ts`. Add tests beside the existing parser tests.
- [x] 3.2 In `web/src/hooks/useTerminalSession.ts` add the constants from `design.md`, record the time of every parsed frame, and expose `link` (`live`, `reconnecting`, `unreachable`), `lastSeenAt` and `caughtUp`. Start reporting a state only after the first heartbeat has been seen from the host (`sawHeartbeat`).
- [x] 3.3 Add the recovery loop to the same hook: on a bare close or silence, raise `attempt` at once and every `RETRY_EVERY_MS`; stop on `closed`, `exit`, or a ticket failure that is not a `NetworkError`; expose `retryNow`. Reset `link` only when a new socket's first frame arrives, not when an attempt starts.
- [x] 3.4 Set `caughtUp` for `CAUGHT_UP_SHOW_MS` when the first status frame of a new socket arrives after history has reloaded.
- [x] 3.5 Test the hook with fake timers and a fake WebSocket: quiet for 5 s gives `reconnecting`; 60 s gives `unreachable` with the right `lastSeenAt`; a `closed` frame never retries; a revived socket gives `caughtUp` once; a user's local sent entry survives the reconnect.

## 4. The states on screen

- [x] 4.1 Build from the design files in `.scratch/terminals-session-design/` (TerminalStates frames 4 and 5, the "Connection" rules in FlowTerminal): reuse the markup and tokens where they fit, else translate into the codebase's components. Create `web/src/components/terminals/ConnectionBar.tsx` (and its CSS module) for "Reconnecting…", "Claude keeps working on the PC meanwhile.", "Reconnected. Caught up." and the "Can't reach this PC" panel with "Retry".
- [x] 4.2 In `web/src/pages/TerminalViewPage.tsx` render `ConnectionBar` between the header and the conversation, replace the status-row text from `connectionText` with "Offline" and "Last seen HH:MM" (browser clock) for `unreachable`, and keep the existing "Disconnected" notice only for `closed`. Do not change `SessionDock` or the message box.
- [x] 4.3 Add component and page tests in `web/src/pages/TerminalViewPage.test.tsx` and a new `ConnectionBar.test.tsx`: each of the three states, Retry calls `retryNow`, and the server banner and the connection state appear independently.

## 5. The 200-message window

- [x] 5.1 In `web/src/components/terminals/ConversationView.tsx` show "Showing the last 200 messages" above the button while earlier entries exist and only the first page is loaded, and rename the button text to "Load earlier" (keep "Loading earlier messages…" while busy). Pass a `firstPageOnly` flag from `useSessionHistory`.
- [x] 5.2 Update `web/src/pages/TerminalViewPage.test.tsx` (the 200-entry test at the history requests) for the new line, the button name and the line disappearing after one load; add the 150-entry case that shows neither.

## 6. Docs and review

- [x] 6.1 Update `wiki/contributing/frontend/Terminals-Page.md` (socket frames, the connection states and their timings, the retry rule, how they differ from the server banner, the history window) and run `python scripts/check_docs.py` from the repo root.
- [x] 6.2 Run the `ui-reviewer` agent against the files in `.scratch/terminals-session-design/` at 1440 px, tablet width and 390 x 844, for the reconnecting, unreachable and window-note states. Fix what it reports or record each deviation in the pull request.

## 7. Tests

- [x] 7.1 Run `cd api; pytest` (full run, default temp folder).
- [x] 7.2 Run `cd web; npm test`, then `cd web; npm run build`.
