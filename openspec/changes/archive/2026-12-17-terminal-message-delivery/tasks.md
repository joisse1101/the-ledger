## 1. Verify the host's behaviour

- [x] 1.1 With a real session through a mock backend under `.scratch/`, check that `client.query` returns once the SDK has accepted the message (also while a turn is running) and record how long it takes. If it blocks until the turn ends, switch the design to acknowledge when the query was written, and say so in design.md.
- [x] 1.2 Check that the relay (`api/app/routers/terminal_relay.py`) passes `sent` and the new `error` fields through to the browser unchanged; note the result in design.md.

## 2. Backend: acknowledgement and duplicate suppression

- [x] 2.1 In `api/app/terminal_host/server.py`, accept an optional `id` on `send` in `parse_inbound` (string, at most 64 characters of letters, digits, `-` and `_`; anything else is an `InboundError`), carried on `Inbound`.
- [x] 2.2 In `_pump_input`/`_apply`, after a successful `session.send` reply `{type: "sent", id}` to that viewer only; on `InputFailedError` and `SessionEndedError` add the id to the `error` frame when the frame had one.
- [x] 2.3 Keep the last `RECENT_MESSAGE_IDS` (50) accepted ids per session; a repeat id replies `sent` without calling the SDK. A frame without an id behaves as today.
- [x] 2.4 Tests in `api/tests/test_terminal_host_server.py`: ack on success, error with id on failure and after the session ended, repeat id delivered once, no id means no ack, bad id refused, ids are per session. Test in `api/tests/test_terminal_websocket.py` that the new frames cross the relay.

## 3. Frontend: delivery state

- [x] 3.1 In `web/src/api/types.ts` and `terminalSocket.ts`, add `id` to the `send` client frame, the `sent` frame and the optional `id` on the `error` frame; parse them in `parseTerminalFrame`. Add tests in the existing `terminalSocket` test file.
- [x] 3.2 In `web/src/hooks/useTerminalSession.ts`, give each sent message an id and a delivery state (`pending`, `sent`, `failed`); set `failed` when the socket closes or reconnects while pending, after `ACK_WAIT_MS` (10 s), or on an `error` frame naming the id; set `sent` on `sent` (also late). Add `retry(id)`. Keep returning false, and keeping the draft, when the socket is not open.
- [x] 3.3 Drop a local copy of a message once saved history holds the same user message (in `web/src/lib/conversation.ts` merge), so a delivered message does not show twice after a reconnect. Add a test.
- [x] 3.4 Tests for the hook in `web/src/pages/TerminalViewPage.test.tsx` (fake socket): ack marks sent, close marks failed, timeout marks failed, late ack recovers, retry reuses the id, the frame is sent once per press.

## 4. Frontend: the Not sent UI and the permission card

- [x] 4.1 Build from `.scratch/terminals-session-design/` (`TerminalStates.dc.html` frame 5, `FlowTerminal.dc.html` "Permission request"), reusing markup where it fits: show "Not sent. The connection dropped." with "Try again" and "Copy text" under a failed message in `ConversationEntry`; the host's error reason shows with it. Try again is disabled while offline. Copy falls back to selectable text when the clipboard is unavailable.
- [x] 4.2 Make sure `MessageBox` never clears or replaces the draft because of a failed send, and add a test with a failed message and a half-typed draft.
- [x] 4.3 In `web/src/components/terminals/PromptDock.tsx` and `PromptDock.module.css`: raised card with a warning-coloured border from the tokens, "Always allow" under the pair on a phone and beside it on wide screens; keep Deny before Allow and "Answered elsewhere".
- [x] 4.4 Render `PromptDock` while the session is open but offline (`TerminalViewPage.tsx`), pass `offline` (link state other than `live`, from change 7), disable Deny, Allow and "Always allow" and show "Reconnect to answer"; keep the last card when the pending read fails. Tests in `PromptDock.test.tsx`: offline disabled, back online enabled, answered meanwhile shows "Answered elsewhere", button order, quiet link not styled as a button.

## 5. Docs and review

- [x] 5.1 Update `wiki/contributing/backend/API-Routes.md` and `wiki/contributing/backend/Security.md` (the `sent` frame, `id` on `send` and `error`), `wiki/contributing/frontend/Api-Layer.md` and `wiki/contributing/frontend/Terminals-Page.md` (delivery states, Not sent, offline permission card). Run `python scripts/check_docs.py` from the repo root.
- [x] 5.2 Run the `ui-reviewer` agent against `.scratch/terminals-session-design/` at desktop, tablet and phone widths for the Not sent message and the permission card.

## 6. Tests

- [x] 6.1 `cd api; pytest` (full run, default temp folder).
- [x] 6.2 `cd web; npm test`, then `cd web; npm run build`.
