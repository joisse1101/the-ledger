# Tasks

## 1. Groundwork

- [ ] 1.1 Download `linked-issues-design.zip` from GitHub issue #183 and unzip it into the git-ignored `.scratch/linked-issues-design/`, unless it is there. Read the files and sections that design.md names. Verify the five files exist and `git status` shows nothing new.
- [ ] 1.2 Add the rules and words to `web/src/lib/linkedIssues.ts` (design D1, D2) and the hooks for add, remove, restore and check to `web/src/api/queries.ts`. Verify with `linkedIssues.test.ts`: each status and reason, the count, the time line with mixed issues, and `isAllClosed` for none, all closed both ways, one open, one unchecked and one failed.

## 2. The section

Satisfies: follow-ups-view (The trail lists the linked issues, Issues are linked and removed on the trail, Linked issues can only be read on another device).

- [ ] 2.1 Build `LinkedIssues.tsx` and put it into `FollowUpTrail.tsx` in place of the plain links (design D1, D7). Verify with `FollowUpTrail.test.tsx`: each status for each kind, none linked, links that open in a new tab, and on another device the same without buttons and no section without issues.
- [ ] 2.2 Add Link an issue, Remove and Undo (design D5, D6). Verify with `FollowUpTrail.test.tsx`: added, refused, already linked, Cancel, removed, undone in its place, the last one removed, a refused Undo, and the focus after each.

## 3. The check and the offer

Satisfies: follow-ups-view (Check status is the only thing that starts a check, The trail says why a check failed, Mark done is offered when every issue is closed, The Linked issues section works by keyboard and screen reader).

- [ ] 3.1 Add `useIssueCheck.ts` and Check status (design D1, D3). Verify with `FollowUpTrail.test.tsx`: busy with a second press ignored, the result and its announcement, one failed, no network with Try again, the Ledger not answering, and no check request on opening, reloading or refreshing.
- [ ] 3.2 Add the offer and hide the other Mark done meanwhile (design D4). Verify with `FollowUpTrail.test.tsx`: offered for both ways of closed, not offered for an open, unchecked or failed issue, after no network or when Done, Not now until the next check, Mark done with Undo, and a suggested session named in the tooltip.
- [ ] 3.3 Docs task: modified `wiki/user-guide/navigating-the-ledger/Follow-Ups.md` (link, remove and check issues on the trail, what each status and reason means), modified `wiki/contributing/frontend/Follow-Ups-Page.md` (the section and the check) and modified `wiki/contributing/frontend/Api-Layer.md` (the hooks). Verify with `python scripts/check_docs.py`.

## 4. Integration checks

- [ ] 4.1 Hand the test task to the `test-runner` agent with the files this change touched, each suite in full: `cd web; npm test`, `cd web; npm run build`, `cd api; pytest ../scripts/tests`. Verify every command it reports has exit code 0.
- [ ] 4.2 Run the app on mock data under `.scratch/`, with fake `gh` and `glab` programs in front of the path so that no real server is asked, and dispatch the `ui-reviewer` agent against the files and sizes design.md names: not checked, partly closed, all closed, no network, one that could not be checked, and the read-only trails. Verify each reported difference is fixed or recorded in design.md.
