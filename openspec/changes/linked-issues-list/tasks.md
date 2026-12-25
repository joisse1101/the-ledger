# Tasks

## 1. The line

Satisfies: follow-ups-view (A row counts its linked issues, Issue counts can only be read on another device).

- [x] 1.1 Download `linked-issues-design.zip` from GitHub issue #183 and unzip it into the git-ignored `.scratch/linked-issues-design/`, unless it is there. Read the four list files that design.md names. Verify they exist and `git status` shows nothing new.
- [ ] 1.2 Add `issueLine` to `web/src/lib/linkedIssues.ts`. Verify with `linkedIssues.test.ts`: one and several issues, each mix of open, closed, not planned, failed and not checked, and never checked.
- [ ] 1.3 Build `IssueLine.tsx` and put it into `FollowUpRow.tsx` (design D1, D3). Verify with `FollowUpsView.test.tsx`: the line for each state, no line without issues, the link to the trail, and on another device no button.

## 2. The check and the offer

Satisfies: follow-ups-view (A row can check its own issues, A row says when a check failed, A row offers Mark done when every issue is closed, Checking from a row works by screen reader).

- [ ] 2.1 Add Check status, the no-network message and Try again with `useIssueCheck` (design D2, D4). Verify with `FollowUpsView.test.tsx`: only the pressed row is checked, two rows at once, busy, failed, no network, the names and the announcement, the focus, and no check request on opening, filtering or refreshing.
- [ ] 2.2 Add the offer (design D2, D4). Verify with `FollowUpsView.test.tsx`: one Mark done, the move to Done with Undo, Not now, and no offer under Done.
- [ ] 2.3 Docs task: modified `wiki/user-guide/navigating-the-ledger/Follow-Ups.md` (the line on a row and checking from the list) and modified `wiki/contributing/frontend/Follow-Ups-Page.md` (`IssueLine` and where its state lives). Verify with `python scripts/check_docs.py`.

## 3. Integration checks

- [ ] 3.1 Hand the test task to the `test-runner` agent with the files this change touched, each suite in full: `cd web; npm test`, `cd web; npm run build`, `cd api; pytest ../scripts/tests`. Verify every command it reports has exit code 0.
- [ ] 3.2 Run the app on mock data under `.scratch/`, with fake `gh` and `glab` programs in front of the path so that no real server is asked, and dispatch the `ui-reviewer` agent against the four list files at the sizes and in the states design.md names. Verify each reported difference is fixed or recorded in design.md.
