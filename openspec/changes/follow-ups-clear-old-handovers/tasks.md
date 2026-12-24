# Tasks

## 1. Backend

Satisfies: follow-ups (every requirement in this change's delta).

- [x] 1.1 Add marking several done and the undo of such an action to the follow-up store, service and routes, with `waiting_since` on each handover, as design D1 and D2 say. Verify with `api/tests/test_follow_up_routes.py`: with and without sessions, one no longer Waiting (nothing changes), a kind that is not a handover, an empty list, undo, undo after one was reopened, undo twice, and 403 from another device.
- [x] 1.2 Docs task: modified `wiki/contributing/backend/API-Routes.md`. Verify with `python scripts/check_docs.py`.

## 2. The page

Satisfies: follow-ups-view (every requirement in this change's delta).

- [x] 2.1 Make sure `.scratch/follow-ups-design/` holds the design files of GitHub issue #173. Build `OldHandoversBanner.tsx` from `SessionsIssues.dc.html` and show it on the Waiting list. Verify with `FollowUpsView.test.tsx`: exactly 7 days, one more hour, one handover (singular wording), and the kinds it shows for.
- [x] 2.2 Build `ClearHandoversDialog.tsx` from `followups-cleanup-default-desktop.dc.html`. Verify with `ClearHandoversDialog.test.tsx`: ticked at first, select all, nothing ticked, not the same work with its undo, the result, undo, a conflict, a failed save that keeps the ticks, and focus after Escape.
- [x] 2.3 Docs task: modified `wiki/user-guide/navigating-the-ledger/Follow-Ups.md` and modified `wiki/contributing/frontend/Follow-Ups-Page.md`. Verify with `python scripts/check_docs.py`.

## 3. Integration checks

- [x] 3.1 Hand the test task to the `test-runner` agent with the files this change touched, each suite in full: `cd api; pytest` (default temp folder), `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`. Verify every command it reports has exit code 0.
- [x] 3.2 Run the app on mock data under `.scratch/` and dispatch the `ui-reviewer` agent at 1440 px against `followups-cleanup-default-desktop.dc.html` and the banner of `SessionsIssues.dc.html`. Verify each reported difference is fixed or recorded in design.md.
