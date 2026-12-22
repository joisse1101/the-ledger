## 1. Preconditions and the data model

Satisfies: handover-issue (the issue keeps its own trace), session-log (Issue events are stored durably).

- [x] 1.1 Check that the four sibling changes are applied in the worktree (not necessarily committed): `after_handover_saved` in `api/app/services/handover_service.py`, `resolve_status` in `api/app/domain/session_status.py`, the evidence union and `PRAGMA foreign_keys = ON` in `api/app/repositories/db/connection.py`, the shared copy hook of change 1 in `web/src/components/sessions/`. Stop and report any that is missing. Verify with a Grep for each name.
- [x] 1.2 Load `jois-data-model-principles` (SQLite reference) first. In `repositories/db/connection.py` add `issue_events` and the two `handovers` columns with their indexes exactly as design D1 (in-place `ALTER` pattern, no backfill), and keep `purge_session` from touching `issue_events` [session-log: Issue events are stored durably]. Verify with `api/tests/repositories/test_session_log_store.py`: an old store upgrades with rows kept, a bad `kind` or `how` is refused, a `resolved` event with a session is refused, an event for an unknown issue is refused with the pragma on, and purge keeps events.
- [x] 1.3 Dispatch the `data-model-reviewer` agent in the foreground (`run_in_background: false`) on the new DDL and decide each finding. Verify the report was read and each finding is fixed or answered in design.md.

## 2. Trace rules (pure)

Satisfies: handover-issue (trace, status, resolve and reopen).

- [x] 2.1 Add `api/app/domain/issue_trace.py`: the status replay of design D2, the trace builder (current session, Now in, carrier-ended hint, "Handed over again", `removable`, `session_deleted`), and the two text renderings (local-time panel text from the trace, UTC text for the route and the tool). Verify with `api/tests/domain/test_issue_trace.py`: handover then resume then handover again, resolve and reopen, remove link restoring the earlier status, a deleted session, a non-handover issue with resolved and reopened, and the two renderings holding the same facts.

## 3. Store and services

Satisfies: handover-issue (creates a resume issue, one issue across handovers, linked by hand, resolve), handover-writer (saved to project memory).

- [x] 3.1 Add to `session_log_store.py`: create the handover issue (issue, event and `handovers.issue_id` in one transaction), add an event, delete a `linked` event, events by issue and by session, the unresolved handover issue of a session (origin or carrier), `open_handover_sessions(ids)` (a handover is open when it has no issue or its issue is not resolved), and `list_issues(session_id)` also matching events. Verify with store tests including a rolled-back transaction when the event insert fails.
- [x] 3.2 Add `services/issue_trace_service.py`: create or join the handover issue, retry creation, link by hand (404 when no session, 409 when already the carrier), remove link, resolve and reopen with their events and the replayed status stored, trace and the trace text. Verify with `api/tests/services/test_issue_trace_service.py` for every scenario of the handover-issue spec except detection.
- [x] 3.3 In `handover_service.py` fill `after_handover_saved` (returns the issue or `{error}`, never raises), store `message_count` with the handover, give each handover its own file (`-2`, `-3`), and add `resume_prompt` (three lines, `~` home, `(Ledger issue #N)`, no handover text, `None` with a reason when the pointer is empty) [handover-writer: Saved to project memory, A handover offers a resume prompt]. Verify with `api/tests/services/test_handover_service.py`: issue created with no `cli` call beyond the handover's own, issue failure keeps the handover, second handover joins the issue, file names differ, prompt text and the empty-pointer case.
- [x] 3.4 Make the session status rules use `open_handover_sessions` in `domain/live_snapshot.py`, `domain/timeline.py` and the transcript list where the statuses change left its stub, so resolving an issue ends Handed over [handover-issue: Only the user resolves]. Verify with `test_live_snapshot.py` and `test_timeline.py`: an original session stays Handed over after a new-session resume, a resolved issue returns Ended or Your turn, a handover with no issue still counts as open.

## 3b. Finding a resume

Satisfies: handover-issue (A resume is found by the Ledger).

- [x] 3.5 Add `reconcile()` to `issue_trace_service.py` with both rules of design D4 (message count or live status for the same id, with the `updated_at` plus 60 seconds fallback; first prompt holding the file name or `Ledger issue #N` for a new session, event time = its `started_at`), ignoring headless cwds, and wire it to the snapshot refresh callback of `LiveSnapshot`. Reads (`list_issues`, the trace, the timeline) must not call it. Verify with `api/tests/services/test_issue_resume_detection.py`: same-session resume, new session from the prompt (original stays Handed over), a headless transcript quoting the token creates nothing, a metadata-only change creates nothing, one event per handover, re-armed by a later handover, and a read before a refresh writes nothing. Check the token survives the real `_normalize_snippet` in one test.

## 4. Routes, schemas and the MCP tool

Satisfies: session-log (Writes need a local request, Handover issues are found through their sessions), mcp-server (get_issue_trace tool).

- [x] 4.1 In `routers/session_log.py` and `schemas/session_log.py` add `POST /api/sessions/{id}/handover/issue`, `GET /api/issues/{id}/trace`, `POST /api/issues/{id}/reopen`, `DELETE /api/issues/{id}/events/{event_id}`, make `POST /api/issues/{id}/sessions` write a `linked` event for a handover issue, make Mark resolved append its event, and add `trace`, `found_in`, Handover evidence items and `evidence_count` to `GET /api/issues`, `handover.resume_prompt` and `handover.issue` to the Timeline card and `GET /api/sessions/{id}/handover`, and `handover_issue` (id, title, status, role origin or carrier) to the session payloads. All writes local-only and CSRF-protected. Verify with `api/tests/test_session_log_routes.py` and `test_handover_routes.py`: 403 from another device for each write, 404, 409, idempotent retry, remote reads allowed and writing nothing.
- [x] 4.2 Add `get_issue_trace(issue_id)` to `api/app/mcp/tools.py` (read-only annotation, no handover text, error for an unknown id, resolved and reopened events only for a non-handover issue) and register it. Verify with the MCP tool tests: Resumed issue shape, unknown id, the tool's text equals the route's, the tool list still has no tool that starts a Claude run, and calling it before a refresh records nothing.
- [x] 4.3 Docs task: modify `wiki/contributing/backend/History-Store.md` (issue events, the two handover columns, purge), `wiki/contributing/backend/API-Routes.md` (the new and changed routes, card and handover fields), `wiki/contributing/backend/MCP-Server.md` (get_issue_trace), `wiki/contributing/backend/Live-Sessions-And-Prompts.md` (replace the Handed over and Resume from handover text: issue, detection, resume prompt, unique files) and `wiki/contributing/backend/Security.md` (new local-only writes, reads write nothing). Verify with `python scripts/check_docs.py`.

## 5. Issues view

Satisfies: web-dashboard (Issues view lists flagged issues, A handover issue shows its states, Handover evidence reads the handover, The For tools panel, Link a live session).

- [x] 5.1 In `web/src/api/types.ts`, `queries.ts` and `lib/issues.ts` add the trace, handover evidence and handover fields, hooks for retry-issue, link, remove link, reopen and the trace text, and use the server trace for handover issues instead of the client-built one. Verify with `cd web; npm run build` and a `lib/issues` test for each trace line kind.
- [x] 5.2 Rebuild the selected handover issue in `IssuesView.tsx` from `HandoverIssue.dc.html` states 1 to 9 and `SessionsIssues.dc.html` (Now in, Last carrier, the Trace with Linked by hand and Remove link, Handover evidence with Read handover, the carrier-ended hint, the Resolved state with Reopen and no resume actions, session deleted with disabled actions and reasons, folder gone, "Carried by", the Handed over and Resumed badges) [web-dashboard: A handover issue shows its states, Handover evidence reads the handover]. Verify with `IssuesFlow.test.tsx` and `IssuesView` tests, one per board state, and the carrier's real status shown in state 2.
- [x] 5.3 Build the "For tools (proposed)" panel with Copy as text (shared Copied pattern, no toast) and the `LinkSessionDialog` (live sessions, Cancel, Link session, the "Session not found" state with Try again) [web-dashboard: The For tools panel, Link a live session]. Verify with component tests for both states and the copied text.
- [x] 5.4 Add Copy resume prompt (shared Copied hook of change 1 generalised to any text) to the Issues view with the inline status "Resume prompt copied. Paste it into Claude Code." [web-dashboard: Copy resume prompt]. Verify with a component test: copied text equals the server prompt, no toast, absent without a handover, disabled with the reason for no file or a deleted session.

## 6. Cards and the write flow

Satisfies: web-dashboard (Copy resume prompt, Handover issue lines on cards and in the confirmation).

- [x] 6.1 In `TimelineCard.tsx`, `SessionDialog.tsx` and `AllList.tsx` (handed-over rows) add Copy resume prompt beside Copy resume command, the card's issue line, "Handover written. Issue created: <title>" (opens Issues with it selected), the issue-failed line with Read handover and Retry creating the issue, and the chip "Resumes: <issue title>" on a carrier. Build from `HandoverManual.dc.html` steps 4, 5 and 7 and `SessionDetail.dc.html`. Verify with `TimelineView.test.tsx`, `SessionDialog.test.tsx` and `AllList.test.tsx` for each state.
- [x] 6.2 Fill the confirmation's extra line "It also creates an issue to track resuming." from the estimate response of claude-on-request and show the issue in the run result. Verify with a `ClaudeRunDialog` test and the walkthrough in 8.4.
- [x] 6.3 Docs task: modify `wiki/contributing/frontend/Sessions-Page.md` (trace, evidence, For tools, Link a live session, Copy resume prompt, issue lines) and `wiki/user-guide/navigating-the-ledger/All-Sessions.md` (what a handover creates, resuming, the trace). Verify with `python scripts/check_docs.py`.

## 7. Integration checks

- [x] 7.1 Hand the test task to the `test-runner` agent with the files this change touched, running one suite at a time and waiting for each: `cd api; pytest` (default temp folder), `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`. Verify every command it reports has exit code 0.
- [x] 7.2 Run `python scripts/check_docs.py` from the repo root and confirm every page of the proposal's Wiki pages list changed. Verify exit code 0.
- [x] 7.3 Dispatch the `ui-reviewer` agent against the running page and the boards `HandoverIssue.dc.html` (states 1 to 9, trace, For tools, resumed in the same session, folder gone), `HandoverManual.dc.html` (issue states, Read handover, Copy resume prompt) and `SessionsIssues.dc.html` (trace, Resumed) in `.scratch/terminal-removal-message-flag-design/` at 1440 px, plus the issue line of `SessionDetail.dc.html`. Verify the report lists a verdict per board state and every difference is fixed or recorded as a deviation.
- [x] 7.4 Run a walkthrough on mock data under `.scratch/` with a fake `claude`: write a handover (issue created), copy the prompt, start a mock session whose first prompt is the prompt (Resumed, original stays Handed over), resume the same id, a headless transcript with the token, a second handover, Link a live session and Remove link, Mark resolved and Reopen, delete the session, `get_issue_trace` over the mock MCP, a request from another device. Verify against the boards and list the board and issue-text differences for the PR.

## Workflow follow-up

- Archive after review. This is change 5 of 5; archive after changes 1 to 4 so the MODIFIED "Issues view lists flagged issues" finds its text in the main spec.
