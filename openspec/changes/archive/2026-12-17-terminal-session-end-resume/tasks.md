## 1. Verify before building

- [x] 1.1 Read the SDK source in `api/.venv` (the process transport and `ProcessError`) and record in design.md which `exit_code` a killed CLI process reports; if none, confirm the fallback (missing code counts as 1, so a kill is a crash). Do not run a real session; use the fakes.
- [x] 1.2 Check `api/tests/terminal_host_fakes.py` can simulate a process error with an `exit_code`, a clean stream end, and a tool call left without a result; extend the fake if it cannot.

## 2. Host: ended_by and the crashed tool

- [x] 2.1 In `api/app/terminal_host/sessions.py` add `ended_by` and `crash_tool` to `Session`, set in `mark_exited` from `ending` and the exit code, and include them in `record()` and `status_frame()`.
- [x] 2.2 Record the crashed tool: scan `_turn_events` for the last `tool_use` without a `tool_result` and store `{tool_use_id, name, summary}`; add the named constant `CRASH_SUMMARY_MAX` (80). Never log the summary.
- [x] 2.3 In `api/app/terminal_host/server.py` add `ended_by` and `crash_tool` to the `exit` frame, and delete the `interrupt` inbound frame from `parse_inbound` and `_apply`.
- [x] 2.4 Delete `Session.interrupt` and its `terminal.input` log op `interrupt`; keep `client.interrupt` inside `_shut_down`. Update the relay note in `api/app/routers/terminals.py` if it names the frame.
- [x] 2.5 Tests in `api/tests/test_terminal_host_sessions.py` and `test_terminal_host_server.py`: `ended_by` is `user` after `end`, `crash` for a nonzero code, empty for code 0; the crashed tool is recorded or empty; a late viewer's first status frame carries them; the `interrupt` frame now gets an error frame; replace the test at line 214 that sends `interrupt`. Add a relay test in `test_terminal_websocket.py`.

## 3. Frontend: contract and hook

- [x] 3.1 In `web/src/api/types.ts` add `ended_by` and `crash_tool` to `TerminalSession`/`TerminalRow` and to the `status` and `exit` socket frames; remove `{ type: "interrupt" }` from the outgoing frames.
- [x] 3.2 In `web/src/api/terminalSocket.ts` parse the new fields (unknown values become null); extend `terminalSocket.test.ts`.
- [x] 3.3 In `web/src/hooks/useTerminalSession.ts` carry `endedBy`, `endedAt` and `crashTool` in the exited connection state and remove `interrupt`; update the hook's tests.

## 4. Frontend: status words and shapes

- [x] 4.1 Add `crashed` to `SessionStatus` in `web/src/lib/terminalRows.ts` (`statusOf` returns it for an exited row with `ended_by` `crash`) and extend `terminalRows.test.ts`.
- [x] 4.2 In `web/src/components/terminals/StatusDot.tsx` and its CSS add the warning-triangle shape and the word "Crashed"; check the rail, strip, sheet and phone list rows show it.

## 5. Frontend: end, ended and crashed screens

- [x] 5.1 Build from the design files in `.scratch/terminals-session-design/` (`FlowTerminal`, `TerminalStates` frames 2 and 3, the "End this session?" dialogs in `Terminals`, `SessionTablet` and `TerminalPhone`): reuse the markup where it fits, else translate it into the existing components.
- [x] 5.2 In `web/src/components/terminals/SessionDock.tsx` remove the Stop button, its `onInterrupt` prop and `StopIcon` if unused, and add the quiet "End session" button in the status row. Remove the Stop tests there and in `TerminalViewPage.test.tsx` (line 364).
- [x] 5.3 In `web/src/pages/TerminalViewPage.tsx` wire "End this session?" through `ConfirmDialog` with the design text and `useEndTerminal`; check whether `ConfirmDialog` can render as a bottom sheet on a phone and add that variant if not.
- [x] 5.4 Add the Resume bar (a new component under `web/src/components/terminals/`) that replaces `MessageBox` when the session exited: "This session has ended.", Resume through `useResumeFlow`, and "Open in Manage Sessions" only on wide screens.
- [x] 5.5 Show the ended lines in the page: "Ended HH:MM, exit code N", "You ended it at HH:MM." for `user`, otherwise "Ended at HH:MM.", and "The conversation is read-only."; replace the old "The session ended" notice.
- [x] 5.6 Show the crashed screen: warning triangle, "This session crashed", "It exited with code N while running <tool>. Your files are as Claude left them." (without the tool part when none), and "Show the last error" which scrolls to and opens the tool card by id in `ConversationView`/`ToolCard`; hide the link when `crash_tool` is empty.
- [x] 5.7 Show a quiet Resume on ended rows in the rail rows and the phone list rows, reusing `useResumeFlow`.
- [x] 5.8 Tests in `TerminalViewPage.test.tsx`, `SessionDock.test.tsx` and the list tests: no Stop anywhere, End dialog confirm and cancel, Ended and Crashed screens, Resume bar replaces the message box, no "Open in Manage Sessions" on a phone.

## 6. Spec text and docs

- [x] 6.1 Update `wiki/contributing/frontend/Terminals-Page.md`, `wiki/contributing/frontend/Api-Layer.md`, `wiki/contributing/backend/API-Routes.md` and `wiki/contributing/backend/Security.md` (frames: no `interrupt`, new `ended_by`/`crash_tool`) and `wiki/contributing/backend/Logging.md` (the `terminal.input` ops and `terminal.end_step_failed`/`exit_timeout` wording), then run `python scripts/check_docs.py`.
- [x] 6.2 Run the `ui-reviewer` agent against the files in `.scratch/terminals-session-design/` at phone, tablet and desktop widths for the End dialog, the Ended screen and the Crashed screen, and fix what it reports.

## 7. Tests

- [x] 7.1 Run `cd api; pytest` (full run, default temp folder).
- [x] 7.2 Then, one suite at a time, run `cd web; npm test` and `cd web; npm run build`.
