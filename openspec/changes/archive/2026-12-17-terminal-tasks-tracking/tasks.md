## 1. Check the SDK's task messages

- [x] 1.1 Read the task and init message classes in `api/.venv/Lib/site-packages/claude_agent_sdk/types.py` and `_internal/message_parser.py` and record which fields each parsed message really has (name, status location: top level or `patch`). Fix `design.md` if it differs.
- [x] 1.2 Spike: run a short script under `.scratch/` that starts one SDK session in a scratch folder, asks it to run a sub-agent and a background shell command, and prints each task message and the Agent tool-use block as JSON. Confirm: the tool name ("Agent" or "Task"), that `tool_use_id` equals the block id, the `task_type` of a background command, whether paused or pending occur, and whether `output_file` is set at start. If the match fails, keep the fall-back chain (task type, then description) and write down what was seen in `design.md`.
- [x] 1.3 Save the observed messages, with paths and text replaced by mock values, as a fixture in `api/tests/terminal_host_fakes.py` for the tests below. Delete the spike script and its output from `.scratch/`.

## 2. Host: the task book

- [x] 2.1 Add `MAX_BACKGROUND_TASKS = 20` (and the Agent tool names constant if kept here) to `api/app/core/terminal_host.py`.
- [x] 2.2 Add `api/app/terminal_host/tasks.py` with a `TaskBook`: start, progress, ended and update handlers, state mapping (paused and pending to waiting, completed, stopped and killed to done, failed to failed), name lookup from remembered Agent tool-use blocks, the 20-task rule (oldest done, then oldest failed, else omitted), `mark_unfinished()` and `snapshot()`. No I/O.
- [x] 2.3 Add tests in `api/tests/test_terminal_host_tasks.py`: each scenario of the "host keeps a list", "named after the sub-agent", "at most 20" and "unfinished" requirements, including an end by update only, an unknown id and the omitted count falling when an unlisted task ends.

## 3. Host: wire it into the session and the frame

- [x] 3.1 In `api/app/terminal_host/sessions.py`, give `Session` a `TaskBook`, feed it from `on_message` (task messages, and Agent tool-use blocks of `AssistantMessage`), and broadcast a `tasks` frame when the snapshot changed.
- [x] 3.2 Add `tasks_frame()` and send it in `Session.attach()` after `status_frame()` and before the turn's events; call `mark_unfinished()` in `Session.mark_exited()` and broadcast before the exit event.
- [x] 3.3 Add tests to `api/tests/test_terminal_host_sessions.py`: a frame on connect with an empty list, with a task started in an earlier turn, a frame on each change, no frame when a progress message changes nothing, and the unfinished frame before the exit on both End and a crash.
- [x] 3.4 Add a test in `api/tests/test_terminal_websocket.py` that a `tasks` frame from the host reaches the browser unchanged, and one in `api/tests/test_terminal_host_server.py` that a viewer attached over the host socket receives it right after `status`.

## 4. Web: parse and hold the list

- [x] 4.1 In `web/src/api/types.ts`, add `BackgroundTask`, `TaskState` and the `tasks` member of `TerminalFrame` (list, omitted count).
- [x] 4.2 In `web/src/api/terminalSocket.ts`, parse the `tasks` frame, dropping items without an id or with an unknown state; add cases to `web/src/api/terminalSocket.test.ts` (valid, bad item dropped, unknown frame still ignored).
- [x] 4.3 In `web/src/hooks/useTerminalSession.ts`, keep the last snapshot as `tasks` (and `omitted`), replace it whole on each frame, and reset it when the session id or attempt changes. Cover it in the hook's test file or `web/src/pages/TerminalViewPage.test.tsx`.
- [x] 4.4 Add `web/src/lib/taskSummary.ts` with a pure function that turns a list and the ended flag into the bar text and counts (zero counts left out, failed, running, waiting, done order, unfinished after the end), with `web/src/lib/taskSummary.test.ts`.

## 5. Web: the bar and the list

- [x] 5.1 Build `web/src/components/terminals/TaskBar.tsx` and its stylesheet from `.scratch/terminals-session-design/` (`Terminals.dc.html`, `SessionTablet.dc.html`, `TerminalPhone.dc.html` task bar; `TerminalStates.dc.html` frame 8 rows), reusing the markup where it fits and the codebase's tokens and `StatusDot` shapes where it does not. The bar is a button with `aria-expanded` that opens an inline list: Main first, then tasks in start order, each row with name, time, state word and description; a failed task shows a cross and "Failed"; an unfinished one shows "Unfinished"; a line for omitted tasks. Rows are not interactive.
- [x] 5.2 Place `TaskBar` above `ConversationView` in `web/src/pages/TerminalViewPage.tsx`, shown only when there is a task.
- [x] 5.3 Add `web/src/components/terminals/TaskBar.test.tsx` for the scenarios of the bar and list requirements (counts, singular, no bar without tasks, ended session, order, omitted line, open and close) and a case in `TerminalViewPage.test.tsx` that a `tasks` frame shows the bar.

## 6. Docs and review

- [x] 6.1 Update `wiki/contributing/frontend/Terminals-Page.md` (the frame list and the bar), `wiki/contributing/backend/API-Routes.md` (the outbound `tasks` frame in the socket paragraph) and `wiki/User-Guide/Terminals.md` (the bar), then run `python scripts/check_docs.py` from the repo root.
- [x] 6.2 Run the `ui-reviewer` agent against the files in `.scratch/terminals-session-design/` at 1440 px, tablet width and 390 px, and fix what it reports for the bar and list.

## 7. Tests

- [x] 7.1 Run `cd api; pytest` (full run, default temp folder) and fix failures.
- [x] 7.2 Run `cd web; npm test`, then `npm run build`, one after the other, and fix failures.
