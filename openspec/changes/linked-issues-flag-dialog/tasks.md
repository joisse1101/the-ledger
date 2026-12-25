# Tasks

## 1. Groundwork

- [ ] 1.1 Download `linked-issues-design.zip` from GitHub issue #183 and unzip it into the git-ignored `.scratch/linked-issues-design/`, unless it is there. Read `FlagIssue.dc.html` sections 33 to 36, `followups-flag-default-mobile.dc.html` and the rules in `followups-issue-check-interaction.dc.html`. Verify the three files exist and `git status` shows nothing new.
- [ ] 1.2 Add `web/src/lib/linkedIssues.ts`, the types and the hooks `useReadIssueLinks` and `useIssueRepo` (design D1, D2). Verify with a new `web/src/lib/linkedIssues.test.ts`: the hint with and without a repo, the announcements, and one and several linked issues.

## 2. The field

Satisfies: follow-ups-view (The flag dialog takes existing issues, Wrong entries stay in the field, Text left in the field counts on save, Linking in the dialog works by keyboard and screen reader).

- [ ] 2.1 Build `LinkIssuesField.tsx` from the design and show it in `FlagDialog.tsx` for Fix later and Bookmark (design D2). Verify with `FlagDialog.test.tsx`: each source, not for Hand over, kept through a change of choice, several entries at once, a refused one that stays, a duplicate, Enter, Remove with its focus, and the announcements.
- [ ] 2.2 Send the draft and the links on save and keep them after a failure (design D3). Verify with `FlagDialog.test.tsx`: valid text left in the field, refused text with nothing saved and the focus on the field, Try again with the same issues, and a double click.

## 3. New issue and saved step

Satisfies: follow-ups-view (Fix later can also create a GitHub issue, The dialog says what was saved and what comes next).

- [ ] 3.1 Make the user choose a repo when the project has none (design D4). Verify with `FlagDialog.test.tsx`: the own repo chosen at first, "Choose a repo" without one, and "Choose a repo." with the focus there and nothing saved.
- [ ] 3.2 Say what was linked on the saved step (design D5). Verify with `FlagDialog.test.tsx`: none, one, two, and linked together with a created and with a refused issue.
- [ ] 3.3 Docs task: modified `wiki/user-guide/navigating-the-ledger/Follow-Ups.md` (link issues while flagging), modified `wiki/contributing/frontend/Follow-Ups-Page.md` (the field and its state) and modified `wiki/contributing/frontend/Api-Layer.md` (the two hooks). Verify with `python scripts/check_docs.py`.

## 4. Integration checks

- [ ] 4.1 Hand the test task to the `test-runner` agent with the files this change touched, each suite in full: `cd web; npm test`, `cd web; npm run build`, `cd api; pytest ../scripts/tests`. Verify every command it reports has exit code 0.
- [ ] 4.2 Run the app on mock data under `.scratch/` and dispatch the `ui-reviewer` agent against `FlagIssue.dc.html` sections 33 to 36 at 1440 px and `followups-flag-default-mobile.dc.html` sections A to D at 390 x 844. Verify each reported difference is fixed or recorded in design.md.
