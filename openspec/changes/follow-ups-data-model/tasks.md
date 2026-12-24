# Tasks

## 1. Store and upgrade

Satisfies: follow-ups (One new flag makes one follow-up, Follow-ups are numbered, Older issues, flags and handovers become follow-ups once, The upgrade loses nothing), session-log (stored durably, refuses an unknown kind or status).

- [x] 1.1 Load `jois-data-model-principles` with its SQLite reference. In `api/app/repositories/db/connection.py` add the tables and indexes of design D1 for a new store, and create a missing `api/.venv` first if there is none. Verify with a new `api/tests/repositories/test_follow_up_store.py`: a new store has the tables, a bad kind or status is refused, and an event that needs a session is refused without one.
- [x] 1.2 Add `api/app/repositories/db/follow_up_upgrade.py` as design D6 says, with the older table shapes moved into it, and call it from `ensure_log_schema`. Verify with `api/tests/repositories/test_follow_up_upgrade.py`, which builds an older store in a temp folder: each row of the mapping, an issue with three flags, a handover with no issue, a bare message flag, an Issue note, a tagged note, a deleted newest issue, a status outside the five, a second start, a failure halfway that leaves the older data, and the copy next to the store.
- [x] 1.3 Replace the issue functions of `session_log_store.py`, `message_flag_store.py`, `checkpoint_flag_store.py` and `note_store.py` with follow-up ones: make a follow-up with its flag and first event in one transaction, add events with a replayed status, undo an action, list by status, kind and session, and the flag counts. `purge_session` keeps follow-ups and events. Verify with the updated tests of these stores, one of them a failed second insert that leaves nothing behind.
- [x] 1.4 Dispatch the `data-model-reviewer` agent in the foreground (`run_in_background: false`) on the new tables and the upgrade. Verify each finding is fixed or answered in design.md.
- [x] 1.5 Docs task: modified `wiki/contributing/backend/History-Store.md` (the tables, the upgrade, the copy and how to go back) and modified `wiki/Glossary.md` (follow-up, kinds, statuses). Verify with `python scripts/check_docs.py`.

## 2. Rules and services

Satisfies: follow-ups (kinds and statuses, history, pickup, link, undo, reopen, handing over again), handover-issue, handover-writer, session-status, session-flags, session-notes.

- [ ] 2.1 Turn `api/app/domain/issue_trace.py` into `follow_up_trace.py` with the replay of design D3 and the text for tools. Verify with `api/tests/domain/test_follow_up_trace.py`: each kind with a pickup, a link, done, reopen and undone events, a bookmark that keeps its link, and a deleted session.
- [ ] 2.2 Turn `issue_trace_service.py` into `follow_up_service.py`: make or update a handover's follow-up, retry, link, done, reopen, undo, list and trace. Keep it free of web code. Verify with `api/tests/services/test_follow_up_service.py`, one test per scenario of the link, undo, reopen and handing-over-again requirements.
- [ ] 2.3 Rewrite `reconcile` as design D5 says and wire it in `api/app/main.py`. Verify with `api/tests/services/test_follow_up_pickup.py`: same session, new prompt, old prompt wording, Fix later by prompt, flagged session carrying on, headless run, metadata only, undo holds over two refreshes, reopen holds, and a new message after an undo.
- [ ] 2.4 Make flags and notes save their follow-up in `message_flag_service.py`, `checkpoint_flag_service.py`, `note_service.py` and `issue_service.py`, and remove tagging, raising, unflagging and the note type Issue. Verify with `test_note_service.py`, `test_issue_actions.py` and the flag route tests.
- [ ] 2.5 Use "the handover's follow-up is Waiting, or missing" as the open-handover rule in `session_log_store.py`, `live_snapshot.py`, `timeline.py` and `transcript_service.py`, and name the follow-up in the prompt of `handover_files.py`. Verify with `test_session_status.py`, `test_timeline.py` and `test_handover_service.py`.

## 3. Routes and the MCP tool

Satisfies: follow-ups (change only on this PC), session-log (Writes need a local request, Timeline read API), mcp-server.

- [ ] 3.1 Add the routes of design D7 in a new `api/app/routers/follow_ups.py` with schemas in `api/app/schemas/`, and remove the old ones. Every write checks locality in the route. Verify with `api/tests/test_follow_up_routes.py`: 403 from another device for each write, 404, 409, invalid values, and reads that record nothing.
- [ ] 3.2 Point `get_issue_trace` at the new service. Verify with `api/tests/test_mcp_tools.py`.
- [ ] 3.3 Docs task: modified `wiki/contributing/backend/API-Routes.md`, modified `wiki/contributing/backend/Live-Sessions-And-Prompts.md`, modified `wiki/contributing/backend/MCP-Server.md` and modified `wiki/contributing/backend/Security.md`. Verify with `python scripts/check_docs.py`.

## 4. The page

Satisfies: web-dashboard (every requirement in this change's delta).

- [ ] 4.1 Change `web/src/api/types.ts`, `web/src/api/queries.ts` and `web/src/lib/issues.ts` to the follow-up shapes and words. Verify with `web/src/lib/issues.test.ts`.
- [ ] 4.2 Update the Issues view, its chips and legend, the message and checkpoint flags, the note form and the session, Timeline and report components that read issues. Remove `IssuePicker.tsx`, `RaiseCheckpointIssueDialog.tsx` and their tests. Verify with the component tests in `web/src/components/sessions/`: counts per chip, Undo link, Mark done from a filled flag, Fix later or Bookmark on a checkpoint, and no type Issue in the note form.
- [ ] 4.3 Docs task: modified `wiki/contributing/frontend/Sessions-Page.md` and modified `wiki/user-guide/navigating-the-ledger/All-Sessions.md`. Verify with `python scripts/check_docs.py`.

## 5. Integration checks

- [ ] 5.1 Hand the test task to the `test-runner` agent with the files this change touched, each suite in full: `cd api; pytest` (default temp folder), `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`. Verify every command it reports has exit code 0.
- [ ] 5.2 Start the backend on an older mock store under `.scratch/` and walk through it: the upgrade, a handover, a mock session with its prompt, undo, a refresh, reopen, a link, and a request from another device. Verify each step gives the status the specs name, and list the steps and results.
