# Tasks

## 1. Issue status check and unused table

- [x] 1.1 Load `jois-data-model-principles` (SQLite reference). Move the status tuple to `repositories/db/connection.py`, have `session_log_store.ISSUE_STATUSES` refer to it, add the CHECK to the `flagged_issues` definition and write the upgrade in design.md's order, replacing the `started` update. Verify with store tests on a mock older store with links, flags, notes and events: all rows and numbers kept, `started` and an unknown value become `open`, a deleted newest number is not reused (also when it was the only issue), a second open changes nothing, and a direct insert or update of an unknown status raises.
- [x] 1.2 Test that a failed upgrade rolls back and leaves foreign keys on, and that two connections opening the same older store both succeed with foreign keys on, including the one that found the upgrade done. Verify both tests pass.
- [x] 1.3 Add `DROP TABLE IF EXISTS issue_portal_starts`, remove its definition, `add_portal_start`, `portal_starts`, `clear_portal_start`, its `purge_session` delete and the tests of them, and fix the `ensure_log_schema` docstring. Verify a store test shows the table gone after opening an older store, and that a search for `portal_start` in `api/` finds only the drop line and that test.
- [x] 1.4 Docs task: modified `wiki/contributing/backend/History-Store.md` (the status check, the upgrade, the removed table) and modified `wiki/contributing/backend/API-Routes.md` (the delete route no longer purges pending portal starts). Verify: `python scripts/check_docs.py` passes.

## 2. Start folder

- [ ] 2.1 Add `transcripts.start_folder` to both stores, fill it in the scanner, and write it in the snapshot insert and the history upsert, keeping a stored value when a scan finds none; the new `ALTER TABLE` ignores only the duplicate column error. Verify with tests: a transcript that `cd`s out of its start folder, one whose first folder is not the start folder, an older store gaining the column, and a pruned row keeping its value.
- [ ] 2.2 Make `ClaudeTranscript.folder` return the column with today's derivation as the fallback, and make `_session_facts` use `folder` and `folder_exists`. Verify with tests in `api/tests/test_folder_fields.py` that the sessions list, session card, Timeline card and handover issue trace all report the start folder after a `cd` out of it and after a `cd` into a subfolder.
- [ ] 2.3 Docs task: modified `wiki/contributing/backend/Data-Layer.md` (the start folder is stored) and modified `wiki/contributing/backend/History-Store.md` (the new column). Verify: `python scripts/check_docs.py` passes.

## 3. Real run of `claude` and `gh`

This group needs the user, so the main session does it itself.

- [ ] 3.1 Have the user create or approve a private throwaway repo. Clone it under `.scratch/`, start one Claude Code session in it with mock content that later changes directory out of the clone, and start the backend with `LEDGER_DATA_DIR` set to a new folder under `.scratch/`. Verify the session and the repo show in the app.
- [ ] 3.2 Run Summarise, Write handover and Copy resume command on that session with the real `claude`, and paste the copied lines in a terminal. Record each result, and where the handover file landed, in `openspec/changes/harden-session-log-and-resume-folder/real-run.md`. Verify the file has one result line per action.
- [ ] 3.3 After the user confirms, run Write an issue with the real `gh` against the throwaway repo and add the result to `real-run.md`, with no repo address or user name. Verify the issue exists in the throwaway repo and the app shows its link.
- [ ] 3.4 Fix each difference from the fakes, with a test that fails without the fix, or list it in `real-run.md` with why it stays. Verify every difference in the file is marked fixed or listed.

## 4. Final check

- [ ] 4.1 Run the full API tests, the docs tooling tests, the web tests and build, and the docs check. Verify every command exits 0, then remove what the change created under `.scratch/`.
