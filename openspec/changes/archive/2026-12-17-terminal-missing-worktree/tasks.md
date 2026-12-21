## 1. Verify against the merged code

- [x] 1.1 Read the merged `terminal_host/sessions.py` and `server.py` and note the real names of: the worktree flag, `ended_by`, the task list and its Unfinished marker, the heartbeat tick, the send acknowledgement. Use those names in the rest of this change.
- [x] 1.2 Check whether change 4 already refuses a start in a missing folder with "That folder no longer exists", and whether change 9 already returns a "Files unavailable" result and change 10 already renders it. Write the finding in design.md (no pull request yet); implement only the gaps below.
- [x] 1.3 Check that a deleted worktree path still resolves to its project through `start_targets.containing_target` using a mock target list (write it as a test in 2.4).

## 2. Backend: detect the missing folder

- [x] 2.1 In `api/app/terminal_host/sessions.py` add `folder_missing` to `Session.record()` and `Session.status_frame()`, and a `check_folder()` method: latched for a running session, re-read for an exited one.
- [x] 2.2 Call `check_folder()` at `attach`, on each heartbeat tick, and in `mark_exited`; broadcast a status frame when the value changes. On the change to true, mark running and waiting tasks Unfinished through the task list's existing end-of-session path.
- [x] 2.3 Make `send`, `set_mode` and `end_task` raise a new `FolderMissingError` while the flag is true; `server.py` answers with an error frame whose message names the removed folder (never the file contents).
- [x] 2.4 Tests in `api/tests/test_terminal_host_sessions.py` and `test_terminal_host_server.py` with a temp folder under the default temp folder: flag at attach, flag after the folder is removed and a tick runs, latch on a running session, re-read on an exited one, refused `send`, `set_mode` and `end_task`, tasks Unfinished.

## 3. Backend: Start fresh and the refused start

- [x] 3.1 In `api/app/services/terminal_service.py` add `start_fresh(session_id, caller, cols, rows)`: read the folder with `_recorded_folder`, find the project with `containing_target`, refuse a folder outside the listed projects like `resume_session`, refuse a missing project folder with "That folder no longer exists", then `_start_in(..., MODE_NEW)` in the default permission mode under the limit.
- [x] 3.2 In `start_session` and `_resume_target` refuse a folder that is not a directory with "That folder no longer exists" before `deps.terminal_host.start` (skip if task 1.2 found it done).
- [x] 3.3 Add `POST /api/terminals/{session_id}/start-fresh` to `api/app/routers/terminals.py` with a body schema in `api/app/schemas/terminals.py` (columns and rows only, no path), behind `_caller`.
- [x] 3.4 Tests in `api/tests/test_terminal_routes.py` with the fake host client: start fresh from a gone worktree, project also gone, folder outside the projects, limit reached, a paired device with and without proof, and the refused start and resume.

## 4. Frontend: the missing-folder state

- [x] 4.1 Build from the design files in `.scratch/terminals-session-design/` (`TerminalStates.dc.html` frame 8; reuse its markup where it fits, else translate it into the existing components): a `MissingFolderPanel` in `web/src/components/terminals/` with the heading, the explanation and the "Start fresh in the project folder" button.
- [x] 4.2 Add `folder_missing` to the status and record types in `web/src/api/types.ts` and parse it in `web/src/api/terminalSocket.ts`; add `startFresh(id)` to the terminal queries and route to the new session on success.
- [x] 4.3 In `web/src/pages/TerminalViewPage.tsx` show the "Worktree missing" or "Folder missing" chip, show the panel in place of the message box and of the Resume bar, and keep the conversation readable; on a phone put the chip in the header's second line.
- [x] 4.4 Hide End task and show Unfinished for tasks in a session with a missing folder; show "Files unavailable" in the Changes tab (skip the render if task 1.2 found it done, keep the test).
- [x] 4.5 Disable the button with the limit sentence at the limit, and show "That folder no longer exists" instead of the button when the server says the project folder is gone.
- [x] 4.6 Check change 5 and 6 keep a failed task listed and openable in a read-only session; fix any gap.
- [x] 4.7 Vitest tests: panel text and button, chip wording for both kinds, ended session shows the panel not Resume, no message box, limit disabled, project-gone text, failed task still opens, Changes tab text.

## 5. Docs and review

- [x] 5.1 Update `wiki/contributing/frontend/Terminals-Page.md` (the panel, chips, Start fresh), `wiki/contributing/backend/Live-Sessions-And-Prompts.md` (the folder check, read-only rule) and `wiki/contributing/backend/API-Routes.md` (the new route), then run `python scripts/check_docs.py`.
- [x] 5.2 Run the `ui-reviewer` agent against `.scratch/terminals-session-design/` at desktop, tablet and phone widths for the states this change touches, and fix what it reports.

## 6. Tests

- [x] 6.1 `cd api; pytest` (full run, default temp folder).
- [x] 6.2 `cd web; npm test`, then `cd web; npm run build`, one at a time.
