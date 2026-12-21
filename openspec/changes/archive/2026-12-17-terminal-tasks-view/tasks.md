## 1. Verify against a real session

- [x] 1.1 Start a real session in a scratch folder (not the user's real projects), run one background task that writes output for a while, and record what its `output_file` holds while it runs and after it ends. Write the result in a comment block at the top of `api/app/terminal_host/sessions.py`'s task-output helper, and note it in `design.md` under the fallback decision.
- [x] 1.2 In the same run, record the fields of a failed task's `TaskNotificationMessage` (is `summary` the error text, is there any exit code) and the message order after `client.stop_task(task_id)` (`TaskUpdatedMessage` `killed`, then `TaskNotificationMessage` `stopped` or not).
- [x] 1.3 Decide from 1.1 the order of sources in the output read (file first or progress lines first) and keep the other as the fallback, as `design.md` describes.

## 2. Host: end a task and read its output

- [x] 2.1 In `api/app/terminal_host/sessions.py`, add `Session.end_task(task_id)`: refuse an unknown or ended task, call `client.stop_task`, wrap SDK errors as `InputFailedError`, and log the op, ids and result without text (as `_log_input` does).
- [x] 2.2 Keep up to `TASK_PROGRESS_MAX_LINES` (200) progress lines per task from `TaskProgressMessage` and the final `summary`, inside `TaskBook` (`api/app/terminal_host/tasks.py`) from `terminal-tasks-tracking`, so the pure class stays free of I/O.
- [x] 2.3 Add `Session.task_output(task_id)`: look the task up in the list, read only its `output_file` (newest `TASK_OUTPUT_MAX_BYTES`, 200 KB), fall back to the progress lines, return text, `truncated` and `source`; raise `SessionNotFoundError`-style error for an unknown task. Put the constants in `api/app/core/terminal_host.py`.
- [x] 2.4 In `api/app/terminal_host/server.py`, accept `{type: "end_task", task_id}` in `parse_inbound` (non-empty string) and `_apply`, and add the control op `task_output` to `_dispatch`.
- [x] 2.5 Host tests in `api/tests/test_terminal_host_sessions.py` and `api/tests/test_terminal_host_server.py` with the fake client from `api/tests/terminal_host_fakes.py`: end a running task, refuse an ended and an unknown one, the task ends only when a `killed` or `stopped` message arrives, output from a file, output cut at the cap, fallback to progress lines, a path not in the list is never opened.

## 3. Backend route and contract

- [x] 3.1 In `api/app/infra/terminal_host_client.py`, add `task_output(session_id, task_id)` over the control channel, with the new op name from 2.4.
- [x] 3.2 In `api/app/services/terminal_service.py`, add the service call; map an unknown task to `NotFound` and log the session id, task id, source and size only.
- [x] 3.3 In `api/app/routers/terminals.py`, add `GET /api/terminals/{session_id}/tasks/{task_id}/output` with the same token and device checks as `get_history`; add the response model in `api/app/schemas/terminals.py`.
- [x] 3.4 Tests in `api/tests/test_terminal_routes.py` (with `api/tests/fake_terminal_host_client.py`): returns text, 404 for an unknown task and session, refused without token or device proof, the log line holds no output text.
- [x] 3.5 Check that a viewer frame `end_task` passes the relay untouched in `api/tests/test_terminal_websocket.py` (add a case).

## 4. Frontend contract and state

- [x] 4.1 In `web/src/api/types.ts`, add `{ type: "end_task"; task_id: string }` to `TerminalClientFrame` and the output response type; in `web/src/api/queries.ts`, add the output fetch through `apiFetch`.
- [x] 4.2 In `web/src/hooks/useTerminalSession.ts`, add `endTask(taskId)` that sends the frame and tracks "ending" per task until the task list shows the task ended, with the 10 s reset (`END_TASK_TIMEOUT_MS`).
- [x] 4.3 Add a hook `useTaskOutput(sessionId, taskId, running)` that fetches once and polls every `TASK_OUTPUT_POLL_MS` (3 s) while the task runs, with cleanup on unmount.
- [x] 4.4 Tests in `web/src/api` and `web/src/hooks` for the frame, the polling stop and the reset after 10 s.

## 5. Task view UI

- [x] 5.1 Build from the design files in `.scratch/terminals-session-design/` (`Terminals.dc.html`, `SessionTablet.dc.html`, `TerminalPhone.dc.html`, `TerminalStates.dc.html` frame 8): reuse the markup where it fits, otherwise translate it into components in `web/src/components/terminals/`.
- [x] 5.2 Make the rows of `TaskBar` pickable and add the open-task state to the session page (`TerminalViewPage.tsx`) and a `TaskView` component: "Viewing <task>, a background task" line, output block, "No output yet", the cut note, "Output is no longer available" on 404, "Back to main".
- [x] 5.3 Hide the message box and quick replies in the task view and show "Tasks report back to the main conversation. Go back to main to message Claude." with Back to main; keep the message box mounted so the draft survives.
- [x] 5.4 Add End task to the status line for running and waiting tasks, with "Ending..." and "Couldn't end the task"; none for done, failed or Unfinished tasks.
- [x] 5.5 Failed task: cross, "Failed" and the summary text, no error line when there is none.
- [x] 5.6 Phone: the "Tasks in this session" sheet opens the task view; tablet and desktop open it from the task list.
- [x] 5.7 Component tests (`TerminalViewPage.test.tsx` and a new `TaskView.test.tsx`): open, back, draft kept, End task shown and hidden by state, failed task, read-only after exit.

## 6. Review and docs

- [x] 6.1 Run the `ui-reviewer` agent against the files in `.scratch/terminals-session-design/` at 390, 768 and 1280 px and fix the differences it reports, or record each as a departure in `design.md`.
- [x] 6.2 Update `wiki/contributing/frontend/Terminals-Page.md` (task view, End task) and `wiki/contributing/backend/API-Routes.md` (the output route, the `end_task` frame), then run `python scripts/check_docs.py` from the repo root.

## 7. Tests

- [x] 7.1 Run `cd api; pytest` (full run, default temp folder).
- [x] 7.2 Then run `cd web; npm test`, then `cd web; npm run build`. Run one suite at a time.
