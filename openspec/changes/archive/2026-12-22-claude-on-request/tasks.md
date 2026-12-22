# Tasks

Each numbered group is one commit-sized concern, with its own tests and docs. Test files are written inside the group that owns the code; test commands run once, in the final test task (6.1), one suite at a time. Boards are in `.scratch/terminal-removal-message-flag-design/`. Spec names in brackets are the requirements a task satisfies.

## 1. Remove the timers and their settings

- [x] 1.1 Confirm changes 1 and 2 are committed on this branch: `grep -rn "terminal_host\|useTerminalSession" api/app web/src` returns nothing and the typed statuses exist in `api/app/domain/session_status.py`. If not, stop and report.
- [x] 1.2 Delete `api/app/checkpoint_loop.py`, `handover_loop.py`, `core/checkpoint_settings.py`, `core/handover_settings.py` and their tests (`test_checkpoint_loop.py`, `test_handover_loop.py`, `tests/core/test_handover_settings.py` and the checkpoint one); remove the imports and tasks from `main.py` (including shutdown). Verify with `grep -rn "checkpoint_loop\|handover_loop" api` returning nothing.
- [x] 1.3 Remove `checkpoint_hours`, `handover_minutes` and their load/save/validate functions from `settings_store.py`, `settings_service.py`, `routers/settings.py` and `schemas/settings.py`; ignore the old keys in the file and in a PUT body; update `test_settings_routes.py`, `test_layers.py` and the store tests [dashboard-settings: Settings shows a Claude calls card]. Verify with those tests updated: GET has no `checkpoints` or `handover`, an old key in the file loads without error.
- [x] 1.4 Drop `run_due`, `RECENT_HOURS`, the checkpoint `MAX_SESSIONS_PER_RUN` constant use in loops and the handover `run_due`/`failures-by-spell` logic from the two services (keep `_summarise` and `_write`), and add a test that asserts nothing in `main.py`'s lifespan starts a task that reaches `ClaudeCli` [claude-on-request: Claude runs only when the user asks]. Verify the test exists and the services still import.
- [x] 1.5 Docs task: modify `wiki/contributing/backend/Logging.md` (remove the `checkpoint.run` and `handover.run` events) and `wiki/contributing/backend/API-Routes.md` (settings section: `checkpoints` and `handover` keys gone). Verify with `python scripts/check_docs.py`.

## 2. Estimate and availability

- [x] 2.1 Add `plan(session_id)` to `checkpoint_service` and `handover_service` that builds the same prompt the run uses and returns model, `ceil(chars/4)` input tokens, the reply cap (300 and 2,000), and `nothing_new`; add the reply-cap sentence to both prompts; take the handover folder from `transcript.cwd` [claude-on-request: Every run is estimated and confirmed first; handover-writer: Handover on request]. Verify with service tests: estimate equals the length of the prompt passed to a fake `cli`, caps at 7,500 and 15,000 tokens, Ended session works, no `cli` call during `plan`.
- [x] 2.2 Add the availability function (reuse the statuses change's helper when present, else a thin `claude_actions.availability(status)`) with the three reasons [claude-on-request: Availability follows the session status]. Verify with a table test over all six statuses.
- [x] 2.3 Add the card field `claude` to the Timeline card in `domain/timeline.py` and the service that fills it (availability, the cheap nothing-new proxy, `again`, in-flight run) [web-dashboard: Timeline cards offer Summarise and Write handover]. Verify with tests for a Working, Needs you, Your turn, Ended and Handed over card.
- [x] 2.4 Add the estimate routes for a session (both actions) and the progress report, local-only, with 404, 409 and `estimate_failed` answers [claude-on-request: Runs are for the PC only]. Verify with route tests including a remote request getting 403 and no `cli` call.

## 3. Run, in-flight state and the report batch

- [x] 3.1 Add `services/claude_run_service.py` (in-memory run registry, one run per key, 409 "Already running.", thread execution, done and failed results) [claude-on-request: A run is tracked while it works]. Verify with tests for start, double start, failure, and the state after completion.
- [x] 3.2 Add the run routes `POST .../checkpoints/summarise` and `.../handover/write` (202, `{confirmed: true}` required, status re-checked, local-only), delete the two `/retry` routes, keep failure persistence (failed checkpoint row, `handover_failures`) and add the `after_handover_saved` hook returning None and `issue: null` in the result [handover-writer: Handover on request, Failed handover and retry]. Verify with route tests: no flag is 400, success saves, failure saves nothing, hook is called once, remote is 403, Working is 409.
- [x] 3.3 Add the report side: `missing_notes` in the report payload, the combined estimate, the batch run of at most 10 newest sessions with per-session results and `session_ids` for Retry failed ones [web-dashboard: The progress report can summarise missing notes]. Verify with service and route tests: two missing, one fails and one stays saved, nothing missing, a Working session never included.
- [x] 3.4 Add a test that the MCP tool list has no tool that starts a Claude run and that `get_progress_report` makes no `cli` call [mcp-server: No tool starts a Claude run]. Verify the test exists.
- [x] 3.5 Docs task: modify `wiki/contributing/backend/Live-Sessions-And-Prompts.md` (rewrite "Checkpoint summariser" and "Handover writer" as on-request, the estimate, the caps, the in-flight state), `wiki/contributing/backend/API-Routes.md` (the new routes, the removed `/retry` routes) and `wiki/contributing/backend/Security.md` (the new local-only routes) and `wiki/contributing/backend/MCP-Server.md` (no Claude-starting tool). Verify with `python scripts/check_docs.py`.

## 4. Settings page

- [x] 4.1 Remove the Checkpoints and Handovers cards, the draft state and `useSaveCheckpointHours`/`useSaveHandoverMinutes` from `SettingsPage.tsx`, `queries.ts` and `types.ts`; add the static "Claude calls" card with the board's text and no control, in `Settings.dc.html` order [dashboard-settings: Settings shows a Claude calls card]. Verify with `SettingsPage.test.tsx` updated: the card text is present, no timer control, no Save in it, same at phone width.
- [x] 4.2 Docs task: modify the user guide Settings page and `wiki/contributing/frontend/Sessions-Page.md` if it mentions the timers. Verify with `python scripts/check_docs.py`.

## 5. Timeline card and progress report

- [x] 5.1 Build `ClaudeRunDialog` (estimating with confirm off, confirm with warning, model, tokens in, reply cap, About line and an optional extra line; estimate failed with Retry) and the query hooks for estimate, run and the polled run state; remove `useRetryCheckpoint`, `useRetryHandover` and `canRetryHandover` [claude-on-request: Every run is estimated and confirmed first]. Verify with component and hook tests for each dialog state and Cancel running nothing.
- [x] 5.2 Add Summarise and Write handover (normal buttons) to `TimelineCard.tsx` with Running, Done, Failed with Retry, Nothing new, the three off reasons as visible text, "Write handover again", and PC-only text on other devices [web-dashboard: Timeline cards offer Summarise and Write handover]. Verify with tests for each state in `HandoverManual.dc.html` steps 1 to 6 and `TimelineStates.dc.html` sections 9 and 10 that belong to this change.
- [x] 5.3 Add Summarise missing notes to `ReportView.tsx` and `TimelineView.tsx`: the button, combined dialog, Running k of N, Done, partial failure with Retry failed ones, nothing missing, PC-only, "No summary yet" [web-dashboard: The progress report can summarise missing notes]. Verify with tests for each state in `SessionsReport.dc.html` and `FlowClaudeOnRequest.dc.html` step 7.
- [x] 5.4 Docs task: modify `wiki/contributing/frontend/Sessions-Page.md` and the user guide pages for the Timeline and the progress report (the two actions, the dialog, availability, PC only, Summarise missing notes). Verify with `python scripts/check_docs.py`.

## 6. Integration checks

- [x] 6.1 Hand the test task to the `test-runner` agent with the files this change touched, running one suite at a time: `cd api; pytest` (default temp folder), `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`. Verify every command it reports has exit code 0.
- [x] 6.2 Run `python scripts/check_docs.py` from the repo root and confirm every page in the proposal's Wiki pages list changed. Verify exit code 0.
- [x] 6.3 Dispatch the `ui-reviewer` agent against the running page and these boards in `.scratch/terminal-removal-message-flag-design/`, at their widths (Settings 1440 px, SettingsPhone 390 x 844), limited to the states that belong to this change: `Settings.dc.html`, `SettingsPhone.dc.html`, `FlowSettings.dc.html`, `FlowClaudeOnRequest.dc.html` (steps 1 to 4b without the issue lines, 6 and 7), `SessionsReport.dc.html`, `TimelineStates.dc.html` (sections 9 and 10), `SessionsTimeline.dc.html` (Summarise and Write handover confirmations) and `HandoverManual.dc.html` (confirm, estimate, running, done, failed, turn running, other device). Verify each artboard and state has a verdict; fix every deviation or record it.
- [x] 6.4 Run a walkthrough on mock data under `.scratch/` with a fake `claude` on the path: both actions with confirm and cancel, an estimate failure, a failed run, leaving the page mid-run, the report batch with one failure, a request from another device. Verify against the boards and report the differences between boards and issue text (Nothing new shown before pressing, Needs you reason line, handover issue lines left to change 5).

## Workflow follow-up

- Archive after review. Change 5 (handover issue and trace) fills `after_handover_saved`, adds the dialog's issue line and the issue-failed state.
