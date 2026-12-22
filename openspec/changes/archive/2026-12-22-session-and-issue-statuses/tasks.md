# Tasks

## 1. Status rules in the backend

- [x] 1.1 In `api/app/domain/session_status.py` remove `UNKNOWN` (an unlisted word gives no status), add `ONGOING`, replace `handover_is_current` with the one `resolve_status` function of design D2 (needs-you, working, working-in-background, then open handover over your-turn and ended), and add `claude_call_block_reason` (D6). Update `waiting_label` to "Needs decision: <tool>", "Needs decision" and "Asking a question" [session-status: all]. Verify with `api/tests/domain/test_session_status.py` cases for every registry word, an unlisted word, a pending prompt, a running handed-over session, a process-less handed-over session, a resumed turn and the three block reasons.
- [x] 1.2 Use it in `domain/live_snapshot.py` (running processes only, optional `status`) and `domain/timeline.py` (`session_status`, `STATUS_FILTERS = all, ongoing, ended, handed-over`, `matches_status` by `ONGOING`, `completed` normalised to `ended`, `count_by_status` without unknown) [session-status, session-log: Timeline filters]. Verify with `api/tests/domain/test_live_snapshot.py` and `test_timeline.py`: a no-status session matches only `all`, `completed` equals `ended`, counts ignore the filter.
- [x] 1.3 Make `status` optional in the schemas, and add the counts per Status option to `GET /api/transcripts` and the progress report like the Timeline's; normalise `completed` in `transcript_service.py`, `progress_report_service.py` and `routers/session_log.py`, refusing other values. Verify with route tests for `status=ended`, `status=completed` and a bad value (`api/tests/test_progress_report.py`, the transcript and timeline route tests).
- [x] 1.4 Update `api/app/mcp/tools.py` (descriptions and the status filter of `list_live_sessions` and `get_progress_report`: values, alias, optional `status`) [mcp-server]. Verify with the MCP tool tests: `completed` is accepted, no `unknown` appears.

## 2. Issue statuses and the migration

- [x] 2.1 Load `jois-data-model-principles` (SQLite reference) first. In `repositories/session_log_store.py` set `ISSUE_STATUSES = (open, handed-over, resumed, written, closed)` and run an idempotent `UPDATE flagged_issues SET status = 'open' WHERE status = 'started'` when the store opens; remove the `started` write from `services/issue_service.py` if change 1 left it. Verify with store tests on a store holding a `started` row (becomes open, links kept, a second open changes nothing) and a refused invalid status [session-log: Flagged issues].
- [x] 2.2 Dispatch the `data-model-reviewer` agent in the foreground (`run_in_background: false`) on `session_log_store.py` and the migration, and decide on each finding. Verify the report is read and every finding is fixed or answered in design.md.

## 3. Web types, filters and helpers

- [x] 3.1 In `web/src/api/types.ts` remove `unknown` from `LiveStatus`, make `status` optional on live, timeline and transcript rows, set `IssueStatus` to the five new values, and add `counts` for the Status options. Verify with `cd web; npm run build`.
- [x] 3.2 Update `lib/sessionFilters.ts` (`StatusFilter = all | ongoing | handed-over | ended`, label Ended, `completed` read from the URL as `ended`, Status out of `summarizeFilters` count and summary but reset by Clear), `lib/issues.ts` (labels and chips, no found-session status filter) and add `lib/sessionStatus.ts` with the availability helper mirrored from D6 [web-dashboard: Filters bar]. Verify with `sessionFilters.test.ts`, an `issues` lib test and a shared table test for the helper reasons.

## 4. Web surfaces

- [x] 4.1 Build `StatusFilterRow` (ButtonSelector with counts) and render it beside the Filters bar on All sessions, Timeline and Report in `SessionsPage` / `SessionsHeader`; remove Status from the `SessionsFilterBar.tsx` panel [web-dashboard: One Status filter row]. Build from `SessionsTimeline.dc.html`, `Sessions.dc.html` and `SessionsReport.dc.html`. Verify with component tests: visible with the panel closed, counts, the choice shared between views, Clear.
- [x] 4.2 Update `StatusBadge.tsx` (no unknown, nothing for a missing status), `LiveList.tsx`, `AllList.tsx`, `TimelineCard.tsx`, `TimelineSummary.tsx` (Completed becomes Ended) and `ReportView.tsx`, and the Live panel wording for the new waiting labels [session-status: Surfaces share one status set; web-dashboard: All sessions, Timeline bands]. Verify with the existing list, Timeline and report tests updated for the new words and a no-badge case.
- [x] 4.3 Rebuild the Issues view with `IssueStatusChips` (All, Open, Handed over, Resumed, Filed as issue, Resolved with counts), the five status badges and icons, the legend, no "In a session", the panel limited to Range and Project, and no session-status filter [web-dashboard: Issue status chips, Issues view lists flagged issues]. Build from `SessionsIssues.dc.html`. Verify with `IssuesView` and `IssuesFlow` tests: counts, All includes resolved, an empty chip, legend text.

## 5. Widget

- [x] 5.1 In `widget/src/shared/types.ts` and `widget/src/renderer/view.ts` drop `unknown`, the raw-status span and its style, and make an absent status untinted with no icon [desktop-widget: Row tints]. Verify with `cd widget; npm test; npm run build` after the widget view tests are updated for the no-status row.

## 6. Docs

- [x] 6.1 Docs task: modify `wiki/contributing/backend/Live-Sessions-And-Prompts.md` (Session status: no unknown, Handed over rule, waiting labels, availability helper). Verify with `python scripts/check_docs.py`.
- [x] 6.2 Docs task: modify `wiki/contributing/backend/API-Routes.md` and `wiki/contributing/backend/MCP-Server.md` (status values, `ended` and the `completed` alias, optional `status`, issue statuses). Verify with `python scripts/check_docs.py`.
- [x] 6.3 Docs task: modify `wiki/contributing/frontend/Sessions-Page.md` (Status row, Filters panel, strip, Issues chips and legend) and `wiki/contributing/services/Widget.md` (no Unknown row). Verify with `python scripts/check_docs.py`.
- [x] 6.4 Docs task: modify `wiki/user-guide/navigating-the-ledger/Live-Sessions.md` and `wiki/user-guide/navigating-the-ledger/All-Sessions.md` (the six statuses, Quiet, the Status row, Handed over). Verify with `python scripts/check_docs.py`.

## 7. Integration checks

- [x] 7.1 Hand the test task to the `test-runner` agent with the files this change touched, one suite at a time: `cd api; pytest`, then `cd api; pytest ../scripts/tests`, then `cd web; npm test`, then `cd web; npm run build`, then `cd widget; npm test; npm run build`. Verify that every command it reports has exit code 0 (the API suite on the default temp folder, not `--basetemp .scratch`).
- [x] 7.2 Run `python scripts/check_docs.py` from the repo root and confirm every page of the proposal's Wiki pages list changed. Verify exit code 0.
- [x] 7.3 Dispatch the `ui-reviewer` agent against the running page and the boards `SessionStatuses.dc.html`, `Sessions.dc.html`, `Main.dc.html`, `LiveTablet.dc.html`, `LivePhone.dc.html`, `QuestionPhone.dc.html`, `FlowDecision.dc.html` and `SessionsIssues.dc.html` in `.scratch/terminal-removal-message-flag-design/`, at their widths, plus `SessionsTimeline.dc.html` and `SessionsReport.dc.html` for the Status row. Verify the report has a verdict per board and state, and record each deviation (including the Live handed-over deviation of D3) in design.md.
- [x] 7.4 Run a walkthrough on mock data under `.scratch/`: sessions in each status, a handed-over session whose process ended, a resumed turn, a status the Ledger does not list, and an issue stored as `started`. Verify each result against the boards.

## Workflow follow-up

- Archive after review; merge the `web-dashboard` and `session-log` deltas with flag-a-message's.
- Change 3 wires `claude_call_block_reason` to its routes; change 5 adds "the handover issue is resolved" to the open-handover input and writes `handed-over` and `resumed` issue statuses.
