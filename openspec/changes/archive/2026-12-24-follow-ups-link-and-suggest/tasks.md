# Tasks

## 1. Edited files

Satisfies: session-edited-files (every requirement).

- [x] 1.1 Load `jois-data-model-principles` with its SQLite reference and add `session_edited_files` to the history store as design D1 says, with its removal in the session delete. Verify with `api/tests/repositories/test_edited_files_store.py`: a new and an existing store, the same file twice, and a deleted session. Then dispatch the `data-model-reviewer` agent in the foreground (`run_in_background: false`) and fix or answer each finding in design.md.
- [x] 1.2 Collect edited files in `api/app/repositories/db/scanner.py` for main and subagent transcripts, as design D2 and D3 say, and write them in `history.py`. Check the tool names against the Claude Code docs. Verify with `api/tests/repositories/test_scanner_edited_files.py`: each tool, a failed and an unanswered call, a subagent, a worktree, a file outside the repo, a memory file, and a pruned transcript.
- [x] 1.3 Measure a refresh on a mock folder of about 300 transcripts under `.scratch/`, before and after, five runs each. Verify the median grows by less than 10 percent and write both numbers in design.md.
- [x] 1.4 Docs task: modified `wiki/contributing/backend/Data-Layer.md` and modified `wiki/contributing/backend/History-Store.md`. Verify with `python scripts/check_docs.py`.

## 2. Suggestion

Satisfies: follow-ups (every requirement in this change's delta).

- [x] 2.1 Add the pure match in `api/app/domain/continuation.py`. Verify with `api/tests/domain/test_continuation.py`: most shared files, a tie, another project, started before, a child session and a dismissed one.
- [x] 2.2 Add the suggestion to the follow-up answers, the dismiss route and `link_session_id` on done, as design D4 and D5 say. Verify with `api/tests/test_follow_up_routes.py`: yes, no, undo of a no, done with and without a link, one Undo for both, a changed suggestion (409), 403 from another device, and a read that records nothing.
- [x] 2.3 Docs task: modified `wiki/contributing/backend/API-Routes.md`. Verify with `python scripts/check_docs.py`.

## 3. The page

Satisfies: follow-ups-view (every requirement in this change's delta), web-dashboard.

- [x] 3.1 Make sure `.scratch/follow-ups-design/` holds the design files of GitHub issue #173. Add the suggestion to `FollowUpRow.tsx` and `FollowUpTrail.tsx` from `SessionsIssues.dc.html` and `HandoverIssue.dc.html`. Verify with their tests: yes, no, undo, why this match, and the tooltip of Mark done.
- [x] 3.2 Build `SessionPickerDialog.tsx` from `followups-picker-default-desktop.dc.html`, open it wherever `LinkSessionDialog.tsx` is used, and remove that file. Verify with `SessionPickerDialog.test.tsx`: each kind before and after a choice, a search with no result, a session that is gone, and focus after Escape.
- [x] 3.3 Docs task: modified `wiki/contributing/frontend/Follow-Ups-Page.md` and modified `wiki/user-guide/navigating-the-ledger/Follow-Ups.md`. Verify with `python scripts/check_docs.py`.

## 4. Integration checks

- [x] 4.1 Hand the test task to the `test-runner` agent with the files this change touched, each suite in full: `cd api; pytest` (default temp folder), `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`. Verify every command it reports has exit code 0.
- [x] 4.2 Run the app on mock data under `.scratch/` and dispatch the `ui-reviewer` agent at 1440 px against `followups-picker-default-desktop.dc.html` and the suggestion states of `SessionsIssues.dc.html` and `HandoverIssue.dc.html`. Verify each reported difference is fixed or recorded in design.md.
