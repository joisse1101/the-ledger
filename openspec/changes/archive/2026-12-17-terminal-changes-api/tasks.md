## 1. Check how the pieces behave before building

- [x] 1.1 Read `api/app/infra/git_diff.py`, `api/tests/test_git_diff.py`, `terminal_service.history` and `api/tests/test_terminal_routes.py` and note the helpers and fakes to reuse (the injected `run`, the fake host client in `api/tests/fake_terminal_host_client.py`).
- [x] 1.2 In a throwaway repo under `.scratch/`, run the three git reads from design.md (`diff --numstat -z --no-renames <base>`, `diff --name-only -z --no-renames <base> HEAD`, `ls-files --others --exclude-standard -z`) and `git diff --no-index` for an untracked file on Windows, and confirm output shapes and exit codes (`--no-index` exits 1 when files differ). If `--no-index` against an empty path fails on Windows, fall back to building the added lines from the file read in binary-safe, capped mode, still refusing symlinks. Remove the repo afterwards.

## 2. Record the baseline on the host

- [x] 2.1 Add `rev_parse_head(folder)` to a new `api/app/infra/git_changes.py` (argument list, `GIT_CHANGES_TIMEOUT_SECONDS`, `NO_WINDOW`, returns None on any failure) with tests in `api/tests/test_git_changes.py`: repo with commits, folder that is not a repo, repo with no commits, timeout.
- [x] 2.2 `api/app/terminal_host/sessions.py`: give `Session` a `base_commit` (optional), include it in `record()`, and pass it from `SessionManager.start` and `_launch`. Test in `api/tests/test_terminal_host_sessions.py`: the record carries it, absent means null.
- [x] 2.3 `api/app/terminal_host/server.py` and `api/app/infra/terminal_host_client.py`: accept and send optional `base_commit` in the start op, leave `HOST_PROTOCOL` as it is (additive). Tests in `api/tests/test_terminal_host_server.py` and the fake host client.
- [x] 2.4 `terminal_service._start_in`: read the folder's HEAD with `rev_parse_head` in a thread and pass it on, for new, continue and resume. Tests in `api/tests/test_terminal_routes.py`: baseline sent for a new start and a resume, start still succeeds when there is no baseline.

## 3. Build the changes reads

- [x] 3.1 In `git_changes.py` add `changed_files(folder, base)` returning files with `added`, `deleted`, `binary`, `committed`, applying `MAX_CHANGED_FILES` and a `truncated` flag, with the untracked rule from design.md. Tests with a real temp repo: edit, commit-then-edit, new untracked file, deletion, binary file, more than 200 files, non-repo.
- [x] 3.2 Add `file_diff(folder, base, path)` returning hunks of `{kind, old_no, new_no, text}` parsed from `git diff -U3`, with `MAX_DIFF_LINES` and `MAX_DIFF_BYTES`, binary handling and the untracked-file and symlink rules. Tests: replaced line numbers, hunk with several changes, untracked file, binary, symlink, oversized diff.
- [x] 3.3 Make sure no log call in the module takes file contents, diffs or full paths; add a test with `log_events` (see `api/tests/test_git_diff.py`) that a timeout logs only the folder's last name.

## 4. Service and routes

- [x] 4.1 `api/app/schemas/terminals.py`: response models for the list and the diff, with the reason union (`folder_missing`, `not_a_repository`, `no_baseline`, `git_failed`).
- [x] 4.2 `terminal_service.py`: `session_changes(portal_id)` and `session_file_diff(portal_id, path)`: find the host record (404 if absent), map folder missing, no baseline, not a repo and git failure to the reasons, refuse a path not in the list (404).
- [x] 4.3 `api/app/routers/terminals.py`: `GET /api/terminals/{session_id}/changes` and `GET /api/terminals/{session_id}/changes/diff`, both through `_caller` so the token, Remote mode and device proof apply. Mind route order next to `/{session_id}/history`.
- [x] 4.4 Route tests in `api/tests/test_terminal_routes.py`: list and diff on a temp repo, unknown id 404, `../x` and absolute path 404, 403 for an unpaired device, each `available: false` reason, an ended session whose folder exists.

## 5. Frontend contract

- [x] 5.1 `web/src/api/types.ts`: add `TerminalChangesFile`, `TerminalChangesResponse`, `TerminalDiffLine`, `TerminalDiffHunk`, `TerminalFileDiff` and the reason type, matching 4.1 field for field.
- [x] 5.2 `web/src/api/queries.ts`: add keys and `useTerminalChanges(portalId, enabled)` and `useTerminalFileDiff(portalId, path, enabled)` using `deviceAuth.terminalFetch` and URL-encoding the path.
- [x] 5.3 `web/src/api/queries.test.tsx`: both hooks call the right URL with the device header, the path is encoded, a disabled hook sends nothing, an unavailable answer is returned as data and not thrown.

## 6. Docs

- [x] 6.1 Update `wiki/contributing/backend/API-Routes.md` (the two routes, reasons, caps, untracked files, the list badge difference) and `wiki/contributing/backend/Live-Sessions-And-Prompts.md` (the recorded baseline and the resume rule); run `python scripts/check_docs.py` from the repo root and fix what it reports.

## 7. Tests

- [x] 7.1 Run `cd api; pytest` (full run, default temp folder) and fix failures.
- [x] 7.2 Then run `cd web; npm test`, then `cd web; npm run build`, one after the other, and fix failures.
