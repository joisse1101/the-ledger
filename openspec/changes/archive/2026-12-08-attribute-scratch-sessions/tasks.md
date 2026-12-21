# Tasks

## 1. Placement matcher

- [x] 1.1 Add `Placement` and `parse_placement(cwd, worktree_folders, scratch_folders)` to `api/app/core/worktrees.py`, building one cached regex over both lists where the leftmost folder wins. Leave `parse_worktree` unchanged. Verify with new cases in `api/tests/core/test_worktrees.py`: a scratch run, a deeper start path (`.scratch/perm-check/cases/ctl-a` gives `perm-check`), scratch inside a worktree (stays worktree), a worktree inside scratch (stays scratch), and no match.

## 2. Scratch-folder setting storage

- [x] 2.1 Add `SCRATCH_FOLDERS_KEY = "scratch_folders"` to `api/app/repositories/settings_store.py` with `load_scratch_folders()` and `save_scratch_folders()`. A missing key loads `(".scratch",)`, and a saved list, including an empty one, loads as saved. Invalid entries are skipped with a warning, as for worktree folders. Verify with new tests in `api/tests/repositories/test_settings_store.py` for the default, an empty saved list surviving a reload, and normalisation.

## 3. Data layer: record, map and reconcile scratch runs

- [x] 3.1 Add the `scratch TEXT NOT NULL DEFAULT ''` column to `ensure_history_schema` in `api/app/repositories/db/connection.py`, with its additive `ALTER TABLE`. Include it in the snapshot and history upsert column lists and in `ClaudeTranscript`. Verify with `api/tests/repositories/test_worktree_schema.py`: a pre-existing `history.db` without the column opens, keeps its rows and reads `scratch` as `''`.
- [x] 3.2 Make `scanner._scan_transcript_file` place the session with `parse_placement` from its first `cwd`, setting `project` to the repo's name and `worktree` or `scratch`. Make `scan_projects` skip a config entry that either kind matches. Verify with tests in `api/tests/repositories/test_scanner_worktrees.py` using an `isolated_db` fixture: a scratch transcript gets project `eval` and scratch `orders-api`, a worktree transcript is unchanged, a transcript whose recorded `.scratch` working directory does not exist on disk is still placed under `eval`, and a `.scratch` config entry is not listed.
- [x] 3.3 Add `repo_folder_of_scratch` to `api/app/repositories/db/paths.py`, and give `project_folder` a `scratch` argument with the `cwd` fallback. Select the `scratch` column in the `_member_rows` and delete queries in `queries.py`. Verify with tests in `api/tests/repositories/test_worktree_membership.py` and `test_db_paths.py`: a scratch transcript is a member of its repo's project, it is deleted with the project, and a repo name containing dashes maps correctly.
- [x] 3.4 Replace `history.correct_worktree_rows` with `correct_placement_rows`, which reconciles `worktree`, `scratch` and `project` in one pass. Call it from `snapshot.startup`. Verify with history tests for each `transcript-history` scenario: a scratch run gained on add, lost on removal, worktree rows left alone, and idempotent.
- [x] 3.5 Update `wiki/contributing/backend/Data-Layer.md` and `wiki/contributing/backend/History-Store.md` to describe scratch placement, the `scratch` column and the combined reconcile. Verify with `python scripts/check_docs.py`.

## 4. Settings API

- [x] 4.1 Add `get_scratch_folders()` and scratch validation to `api/app/services/settings_service.py`, rejecting a folder that is in the other list (from the same request, else as saved). Make `save_settings` accept `raw_scratch_folders` and apply either list under `refresh.lock` with a single `correct_placement_rows` and `snapshot.refresh()`. Verify with tests in `api/tests/services/test_settings_service.py`: a cross-list duplicate is rejected with nothing saved, and saving both lists reconciles once.
- [x] 4.2 Add `scratch_folders` to `api/app/schemas/settings.py` and `api/app/routers/settings.py`, as an additive `{path, built_in: false}` list in `GET` and an optional list in `PUT`. Verify with `api/tests/test_settings_routes.py`: `GET` on a fresh store returns `.scratch`, and `PUT` of an empty list round-trips. Update `wiki/contributing/backend/API-Routes.md` and run `python scripts/check_docs.py`.

## 5. Work-stream label

- [x] 5.1 Make `overview_stats.GROUP_KEYS["worktree"]` return `scratch <name>` for a scratch session. Verify with `api/tests/domain/test_overview_stats.py`: a scratch run is its own entry, and a branch and a scratch run named `smoke` stay separate. Also verify that the Overview project figure counts scratch sessions under their repo.

## 6. Settings page

- [x] 6.1 Extract a `FolderListCard` component from the worktree card in `web/src/pages/SettingsPage.tsx`. Render it for worktree folders and for a new "Scratch folders" card with its own help text. Add `scratch_folders` to `web/src/api/types.ts` and `web/src/api/queries.ts`. Verify with `web/src/pages/SettingsPage.test.tsx`: the scratch card lists `.scratch` with a remove control, adding sends `scratch_folders`, and a server rejection shows its message. `npm test` and `npm run build` pass.
- [x] 6.2 Document scratch folders in `wiki/User-Guide/Settings.md`, and the `scratch <name>` work stream in `wiki/User-Guide/Projects.md`. Verify with `python scripts/check_docs.py`.

## 7. Integration check

- [x] 7.1 Run the full suites and confirm each exits 0: `cd api; pytest`, `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build` and `python scripts/check_docs.py`.
- [x] 7.2 Against a mock `~/.claude` under `.scratch/` with an `eval` repo holding `.scratch/orders-api`, `.scratch/smoke` and `.trees/run-1/.scratch/case-a` sessions, start the API with that home and check `/api/overview`. It shows one `eval` project and no `orders-api` or `smoke` project, and `eval`'s charts show `scratch orders-api`, `scratch smoke` and `wt run-1`.

## Workflow follow-up

- Archive the change once reviewed, after the wiki pages above match the shipped behaviour.
