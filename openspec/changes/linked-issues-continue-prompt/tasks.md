# Tasks

## 1. Prompt and note file

Satisfies: follow-ups (The Continue prompt names every linked issue, Every follow-up that is not Done has a prompt to continue it, Continuing writes a note file for a Fix later or a Bookmark).

- [x] 1.1 Write the block in `handover_files.py` and use it in the prompt of each kind and in the note file (design D1 to D4). Verify with `api/tests/services/test_follow_up_prompt.py`: each kind with none, one and two issues, a self-hosted server, a long note with ten issues, the block before the last line when everything fits and after it when not, no saved title in the text, the same file after an issue was linked, and an unchanged prompt on a session card in `test_handover_service.py`.
- [x] 1.2 Verify with a test in `test_follow_up_pickup.py` that a session started with such a prompt picks up the follow-up, for each kind, with two issues and with fifty, using the first prompt as the scanner stores it.
- [x] 1.3 Docs task: modified `wiki/contributing/backend/API-Routes.md` (the prompt route) and modified `wiki/user-guide/navigating-the-ledger/Follow-Ups.md` (what the prompt names). Verify with `python scripts/check_docs.py`.

## 2. Dialog

Satisfies: follow-ups (The Continue prompt names every linked issue).

- [x] 2.1 Download `linked-issues-design.zip` from GitHub issue #183 and unzip it into the git-ignored `.scratch/linked-issues-design/`, unless it is there. Make the longer prompt wrap in `ContinueDialog.tsx` as drawn (design D5). Verify with `ContinueDialog.test.tsx` that the whole prompt with its line breaks is shown and copied.

## 3. Integration checks

- [x] 3.1 Hand the test task to the `test-runner` agent with the files this change touched, each suite in full: `cd api; pytest` (default temp folder), `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`. Verify every command it reports has exit code 0.
- [x] 3.2 Run the app on mock data under `.scratch/` and dispatch the `ui-reviewer` agent against `followups-continue-default-desktop.dc.html` at 1440 px and `followups-continue-default-mobile.dc.html` at 390 x 844, in each state the files show. Verify each reported difference is fixed or recorded in design.md.
