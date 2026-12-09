# Tasks

Run every command from `api/` unless a task says otherwise, through `api\.venv\Scripts\python.exe`. Use mock data and
temp folders only. Only logging calls change: no route, service result or response may change. Group 1 must finish
before any other group. Each group is one commit, and the full test suite runs once, in group 10.

## 1. Reconcile with change 1 and set the convention

- [ ] 1.1 Read the built code of `add-backend-logging` (`api/app/core/log_context.py`, `log_format.py`, `log_setup.py`, `request_log.py`, its tests and `wiki/Backend/Logging.md`), compare the event helper's signature, the record fields, the `exc_info` keyword and the security scope key with `design.md` and the spec, and revise this change's artifacts with `/opsx:update` wherever they differ; verify `openspec validate migrate-services-to-structured-logging --strict` passes and the design's open question about the generic 5xx line is answered.
- [ ] 1.2 Add `api/tests/log_events.py`, a helper that turns `caplog` records into `(event, level, attributes)` tuples; verify `api/tests/test_log_events_helper.py` covers an event with attributes, an old-style message with none, and a record from a request carrying its `trace_id`.
- [ ] 1.3 Add `api/tests/test_logging_conventions.py`: an AST scan of `api/app/` that fails on a logger named with a string literal and on a direct `.debug/.info/.warning/.error/.exception/.critical` call on a logger, with the core logging modules exempt and a `PENDING` set naming every module still to migrate (the 24 modules listed in groups 2 to 9); verify it passes now, and that adding a violating module to a scratch copy of `app/` makes it fail.
- [ ] 1.4 Add the "Events" section to `wiki/Backend/Logging.md` (naming, allowed attributes, the privacy rule, how to add an event, the `PENDING` mechanism); verify `python scripts/check_docs.py` passes from the repo root.

## 2. Files

- [ ] 2.1 In `api/app/services/file_service.py`, move the four calls to events (`file_drop.upload` with `result` `ok` or `disk_full`, `file_drop.download`, `file_drop.delete`), add `file_drop.link_issued` and `file_drop.ticket_refused` (WARNING, no ticket value), and name the logger with `__name__`; verify `api/tests/test_file_routes.py` is updated to read events (the three operation lines and the ticket-never-logged test) and passes, with new cases for the issued link and the refused ticket.
- [ ] 2.2 Remove `file_service.py` from `PENDING` and update `wiki/Backend/API-Routes.md` (the line that describes `file_drop op=...`) and the catalog in `wiki/Backend/Logging.md`; verify `python scripts/check_docs.py` and `pytest tests/test_logging_conventions.py tests/test_file_routes.py -q` pass.

## 3. Devices

- [ ] 3.1 In `api/app/services/device_service.py` and `api/app/repositories/device_store.py`, move every call to events (`device_pairing.request/approve/reject/revoke/proof_refused`, `device_store.unreadable/entry_skipped`), stop logging the short pairing code, and name loggers with `__name__`; verify `api/tests/test_device_pairing.py` and `api/tests/test_device_routes.py` gain cases that assert each event and that the code never appears in any record.
- [ ] 3.2 Remove both modules from `PENDING`, update the device-pairing lines in `wiki/Backend/Security.md` or the page that describes pairing, and the catalog; verify `python scripts/check_docs.py` and the two test files pass.

## 4. MCP

- [ ] 4.1 In `api/app/core/security.py`, store the resolved MCP key ID in the request scope when a key is accepted (no change to any response); verify `api/tests/core/test_security.py` shows the ID in the scope for a valid key and none for a refused one.
- [ ] 4.2 In `api/app/services/mcp_key_service.py` and `api/app/repositories/mcp_key_store.py`, move the calls to events (`mcp_key.create/revoke/unreadable/entry_skipped`); verify `api/tests/test_mcp_key_routes.py` and `api/tests/services/test_mcp_key_service.py` assert them and that no key value appears in any record.
- [ ] 4.3 In `api/app/mcp/tools.py`, wrap every tool once in `register` with a function that logs `mcp.tool_call` (tool name, key ID or `local`, duration, `result`) and keeps the wrapped signature; verify `api/tests/test_mcp_tools.py` and `api/tests/test_mcp_endpoint.py` still pass unchanged for the tool list and schemas, and new cases show one event per call, `local` without a key, and no argument or result data in the record.
- [ ] 4.4 Remove the migrated modules from `PENDING`, update `wiki/Backend/MCP-Server.md` and the catalog; verify `python scripts/check_docs.py` passes.

## 5. Settings and widget

- [ ] 5.1 In `api/app/services/settings_service.py`, `api/app/repositories/settings_store.py` and `api/app/services/widget_service.py`, move the calls to events (`settings.save_refused`, `settings.unreadable`, `settings.value_skipped` with the setting's name and reason in place of the five separate warning texts, `widget.workouts_open_failed`) and add `settings.save` listing the names of the changed settings and never their values; verify `api/tests/repositories/test_settings_store.py` (including the remote-hours case that reads old text), `api/tests/test_settings_routes.py` and `api/tests/services/test_settings_service.py` assert the events, and that a saved value never appears in a record.
- [ ] 5.2 Remove the three modules from `PENDING` and update the settings lines in `wiki/Contributing/Setup-And-Run.md` or the settings page plus the catalog; verify `python scripts/check_docs.py` passes.

## 6. Live prompts and auto-approve

- [ ] 6.1 In `api/app/domain/pending_decisions.py` move `auto_approved` to `prompt.auto_approved`; in `api/app/services/decision_service.py` log `prompt.answer` (session, prompt, decision kind) after a successful answer; in `api/app/services/auto_approve_service.py` log `auto_approve.set`; verify the existing decision and auto-approve route tests gain cases that assert each event and that a typed reason, answers and `tool_input` never appear in any record.
- [ ] 6.2 Remove the migrated modules from `PENDING`, update `wiki/Backend/Live-Sessions-And-Prompts.md` ("Logging and the UI wait") and the catalog; verify `python scripts/check_docs.py` passes.

## 7. Remote mode

- [ ] 7.1 In `api/app/services/remote_service.py` log `remote.enable`, `remote.disable` and `remote.sign_in_code_issued` (address count only); in `api/app/infra/remote_gateway.py` and `api/app/infra/remote_system.py` move the calls to `remote.failed` (ERROR with traceback and the step), `remote.compose_down_failed` and the legacy-cleanup warning; verify `api/tests/infra/test_remote_gateway.py` (the case reading `"pipe closed"`) and `api/tests/infra/test_remote_system.py` assert events, and new tests show no token, sign-in link or QR data in any record.
- [ ] 7.2 Remove the three modules from `PENDING`, update the Remote mode lines in `wiki/Backend/Live-Sessions-And-Prompts.md` and `wiki/Services/Gateway.md`, and the catalog; verify `python scripts/check_docs.py` passes.

## 8. Sessions, projects and snapshot

- [ ] 8.1 In `api/app/services/session_service.py` log `session.delete` and `session.open_repo`; in `api/app/services/project_service.py` log `project.delete` (transcript folders removed and the folder's last name segment); verify the session and project route tests assert each event on success, none on a refused delete, and no full path in the project event.
- [ ] 8.2 Log `snapshot.rescan` (trigger `startup`, `timer` or `manual`, and duration) from `api/app/refresh.py` and `api/app/services/snapshot_service.py`, and move the background failure to `snapshot.refresh_failed` with its traceback; add `core` to the `refresh` entry of `ALLOWED` in `api/tests/test_layers.py` because `refresh.py` now imports `app.core`; verify a test shows one event per trigger and that a failing timed rescan logs ERROR and the loop keeps running.
- [ ] 8.3 Move the remaining calls in this area: `api/app/domain/context/detail.py` to `context.breakdown_failed` (updating `api/tests/domain/test_context.py`, which filters on logger `"ledger"` and reads the session ID from text), and `api/app/infra/repo_cli.py` and `api/app/services/project_repo_service.py` to `repo_cli.failed` and `repo_cli.unreadable_output`; verify `api/tests/infra/test_repo_cli.py` and the context test assert events.
- [ ] 8.4 Remove the migrated modules from `PENDING`, update `wiki/Backend/Stats-And-Queries.md` or `wiki/Backend/Data-Layer.md` for the rescan events and the catalog; verify `python scripts/check_docs.py` and `pytest tests/test_layers.py tests/test_logging_conventions.py -q` pass.

## 9. Terminals

- [ ] 9.1 In `api/app/services/terminal_service.py`, `api/app/services/terminal_target_service.py` and `api/app/routers/terminal_relay.py`, move the calls to `terminal.start/end/create_worktree/live_lookup_failed/relay_closed` with the session, target, mode and caller; in `api/app/infra/git_worktree.py` use `git_worktree.add_failed` with the exit code and the path; verify `api/tests/test_terminal_routes.py`, `api/tests/services/test_terminal_target_service.py` and `api/tests/infra/test_git_worktree.py` assert the events and that no terminal output or input appears in any record.
- [ ] 9.2 In `api/app/terminal_host/server.py` and `api/app/terminal_host/sessions.py`, move the calls to `terminal_host.idle_exit`, `terminal_host.shutdown_requested`, `terminal.write_failed`, `terminal.resize_failed` and `terminal.exit_timeout`; verify `api/tests/test_terminal_host_server.py` and `api/tests/test_terminal_host_sessions.py` assert the events in the host's own log file, with the request's `trace_id` on the lines for a start call.
- [ ] 9.3 Remove the migrated modules from `PENDING` and update `wiki/Frontend/Terminals-Page.md` or `wiki/Services/Hooks.md` where they describe the host's logs, and the catalog; verify `python scripts/check_docs.py` passes.

## 10. Integration checks

- [ ] 10.1 Delete the `PENDING` set from `api/tests/test_logging_conventions.py` so the guard is absolute; verify the test passes and a scratch module with `logging.getLogger("x")` and a `log.info("a")` call makes it fail.
- [ ] 10.2 Run the full backend suite from `api/` with pytest's default temp folder (not `--basetemp`), then `pytest ../scripts/tests`, then `openspec validate migrate-services-to-structured-logging --strict` from the repo root; verify all three exit 0.
- [ ] 10.3 Start the backend once with `LEDGER_DATA_DIR` and `LEDGER_LOG_DIR` pointing into `.scratch/`, no Remote mode, and exercise one operation per area against mock data (drop a file, request a pairing, create an MCP key, save a setting, delete a mock session, rescan); verify `backend.jsonl` holds the matching events with the request's `trace_id`, none of the never-logged values, and no line in the old free-form style; then delete the `.scratch/` folder contents.

## Workflow follow-up

- Archive `add-backend-logging` before applying this change, then run group 1.1 and update the wiki pages as written there.
- Archive this change after review.
