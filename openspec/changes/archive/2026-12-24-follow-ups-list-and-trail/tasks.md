# Tasks

## 1. Groundwork

- [x] 1.1 Download `follow-ups-design.zip` from GitHub issue #173 and unzip it into the git-ignored `.scratch/follow-ups-design/`, unless it is there. Read `SessionsIssues.dc.html`, `HandoverIssue.dc.html` and `followups-list-empty-desktop.dc.html`. Verify the three files exist and `git status` shows nothing new.
- [x] 1.2 Rename the MCP tool to `get_follow_up_trace` in `api/app/mcp/tools.py` [mcp-server: get_follow_up_trace tool]. Verify with `api/tests/test_mcp_tools.py`: the new name, an unknown number, and no `get_issue_trace` in the tool list.
- [x] 1.3 Docs task: modified `wiki/contributing/backend/MCP-Server.md` and modified `wiki/user-guide/additional-services/MCP-Server.md`. Verify with `python scripts/check_docs.py`.

## 2. List

Satisfies: follow-ups-view (filters, row, actions, buttons, empty, failures), web-dashboard (header, Filters bar).

- [x] 2.1 Turn `web/src/lib/issues.ts` into `followUps.ts` as design D2 says. Verify with `web/src/lib/followUps.test.ts`: age text, wording per source and per link, and the actions for each kind and status.
- [x] 2.2 Add the `followups` view to `web/src/lib/sessionFilters.ts`, `useSessionFilters.ts`, `SessionsHeader.tsx` and `SessionsPage.tsx`, with the older address read as the new one. Verify with `SessionsPage.test.tsx` and `sessionFilters.test.ts`: the count of Waiting, an older link with an issue number, and no Filters bar on the view.
- [x] 2.3 Build `FollowUpsView.tsx` and `FollowUpRow.tsx` from `SessionsIssues.dc.html` and the empty state from `followups-list-empty-desktop.dc.html`, without the parts design.md lists as later. Verify with `FollowUpsView.test.tsx`: each kind and status, counts per kind, Mark done with Undo, Undo link, Reopen, focus on the message after an action, nothing matches, empty, and both failures.

- [x] 2.4 Let Undo take back a Reopen and put an undone link back, as design D7 says [follow-ups: Undo restores what was there before, Undo link can be taken back], and offer Undo on both messages of the list; modified `wiki/contributing/backend/API-Routes.md`, `History-Store.md` and `Security.md` there. The new column is reviewed by the `data-model-reviewer` agent. Verify with `test_follow_up_service.py`, `test_follow_up_routes.py` (403 from another device), `FollowUpsView.test.tsx` and `python scripts/check_docs.py`.

## 3. Trail

Satisfies: follow-ups-view (The trail shows where a follow-up went, The trail shows the handover note).

- [x] 3.1 Build `FollowUpTrail.tsx` from `HandoverIssue.dc.html`: Waiting, Picked up, Done by a link, Done by the user, after Undo, reopened, the handover note, a deleted session, and an older follow-up with several flags. Verify with `FollowUpTrail.test.tsx`, one test per state.
- [x] 3.2 Point every "Show issue" and "Show in Issues" link at the trail or the list, and remove `IssuesView.tsx`, `IssueEvidenceList.tsx`, `IssueStatusBadge.tsx`, `IssueStatusChips.tsx`, `HandoverIssueParts.tsx`, their styles and tests. Verify with `npm run build` in `web/` and a search that finds no import of them.
- [x] 3.3 Docs task: added `wiki/user-guide/navigating-the-ledger/Follow-Ups.md`, added `wiki/contributing/frontend/Follow-Ups-Page.md`, both listed in modified `wiki/_Sidebar.md` and modified `wiki/Home.md`; modified `CLAUDE.md` (routing row, file under 8 KB); modified `wiki/contributing/frontend/Sessions-Page.md`; modified `wiki/user-guide/navigating-the-ledger/All-Sessions.md`. Verify with `python scripts/check_docs.py`.

## 4. Integration checks

- [x] 4.1 Hand the test task to the `test-runner` agent with the files this change touched, each suite in full: `cd api; pytest` (default temp folder), `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`. Verify every command it reports has exit code 0.
- [x] 4.2 Run the app on mock data under `.scratch/` and dispatch the `ui-reviewer` agent against `SessionsIssues.dc.html`, `HandoverIssue.dc.html` and `followups-list-empty-desktop.dc.html` at 1440 px, naming the parts design.md leaves for later. Verify each reported difference is fixed or recorded in design.md.
