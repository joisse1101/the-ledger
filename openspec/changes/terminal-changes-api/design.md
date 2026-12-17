## Context

The Changes tab shows what Claude changed in a session's folder. The design files (`Terminals.dc.html`, `SessionTablet.dc.html`, `TerminalPhone.dc.html`, the "Changes" tab; `FlowTerminal` line "The Changes tab shows each changed file as a diff with line numbers, plus whether it is committed"; `TerminalStates` frame 8 for "Files unavailable") only show the result. This change builds the data. It follows the brief's decision: the baseline is the HEAD commit recorded when the session starts; a file is "committed" when it differs between that HEAD and the current HEAD; diffs run from that HEAD to the working tree.

Known from the code: `terminal_service._changes_for` calls `git_diff.diff_stat`, which runs `git diff HEAD --shortstat` with a 5 s timeout, argument list, no shell, and caches per folder for 15 s. It counts staged and unstaged edits, not untracked files. The host (`api/app/terminal_host/sessions.py`) owns the session record (`Session.record()`); the backend only asks the host for it. `GET /api/terminals/{id}/history` already shows the pattern for a per-session read route (`terminal_service.history`).

## Decisions

### Record the baseline in the backend and keep it on the host record

The backend runs `git -C <folder> rev-parse HEAD` in `_start_in` (new, continue and resume all pass through it) and sends the result as an optional `base_commit` in the start request. The host stores it on `Session` and returns it in `record()`. The backend keeps no table of its own.

Reason: the record already lives with the session, survives a backend restart because the host is a separate process, and is purged with the session. The brief fixes that session state lives in the host. An optional field is additive: the existing comment on `TRACE_ID_FIELD` shows this repo does not bump `HOST_PROTOCOL` for that. Alternative: the host runs git itself in `_launch`. Rejected because the host would gain a git dependency and the backend already has the git helpers and their fakes for tests.

A resume gets a new baseline (HEAD at resume time). Reason: the resumed process starts now, and the old baseline is lost when the old host record is purged. The consequence is that after a resume, earlier edits that were already committed no longer show as changes. That matches "changes in this run of the session".

### A separate module for the lists and diffs

New `api/app/infra/git_changes.py` runs only argument-list git calls with the 5 s timeout, like `git_diff.py`. It does three reads for the list: `git diff --numstat -z --no-renames <base>` (working tree against the baseline, staged and unstaged), `git diff --name-only -z --no-renames <base> HEAD` (the committed set) and `git ls-files --others --exclude-standard -z` (untracked). An untracked file counts all its lines as added. Binary files show `-` in numstat and become `binary: true`.

Renames are not detected (`--no-renames`), so a rename is one deleted and one added file. Reason: it keeps paths one per entry and the diff route simple. The tab can group them later if wanted.

Untracked files are included although the list badge from `diff_stat` leaves them out. Reason: a file Claude newly creates is the most common change, and a tab without it would look broken. The cost is that the badge count on the Terminals list and the tab's file count can differ by the untracked files. Change 10 should not compare them; this is recorded as a risk and in the Terminals page wiki note.

### The diff route only accepts a path from the list

`GET .../changes/diff?path=...` first builds the changed-file list, then refuses any path not in it. The path then goes to git after `--` as an argument, never into a shell. Reason: this keeps `../`, absolute paths and unlisted files out without writing a path parser. The cost is one extra list computation per diff call; both are bounded by the 5 s timeout and the 200-file cap.

For an untracked file the diff is taken with `git diff --no-index -- <empty> <file>`. A symlink is reported as binary and never followed, so a link cannot make the server read outside the folder.

The diff is parsed from `git diff -U3` into hunks of `{kind: context|added|removed, old_no, new_no, text}`. The route returns structured lines rather than raw text so the tab does not parse diffs and the line numbers are exact.

### Routes and shapes

- `GET /api/terminals/{session_id}/changes` returns `{available, reason, base_commit_short, files: [{path, added, deleted, binary, committed}], truncated}`. `added` and `deleted` are null for binary files. `reason` is null when available. `base_commit_short` is the first 7 characters, for display only.
- `GET /api/terminals/{session_id}/changes/diff?path=` returns `{available, reason, path, binary, hunks, truncated}`.
- `session_id` is the portal session id, as in the history route. The portal id is not the Claude session id.
- A 404 for an unknown portal id; every unavailable case is a 200 with `available: false`, because "Files unavailable" is a normal screen state, not a failure.

Caps (named constants in `git_changes.py`): `GIT_CHANGES_TIMEOUT_SECONDS = 5`, `MAX_CHANGED_FILES = 200`, `MAX_DIFF_LINES = 2000`, `MAX_DIFF_BYTES = 256 * 1024`. These are design choices, not measured limits.

No server cache. Reason: the tab needs fresh data after each Claude edit, and the call is bounded. If the tab polls, change 10 chooses the interval. Alternative: reuse the 15 s `_changes_cache`. Rejected because it would show stale files right after an edit.

### Logging

Log lines name the event, session id, file count and duration only. The existing `git_diff` pattern logs the folder's last name on a failure; this change does the same and never logs paths of files, diffs or full folder paths.

### Frontend contract only

`web/src/api/types.ts` gains `TerminalChangesFile`, `TerminalChangesResponse`, `TerminalDiffLine`, `TerminalDiffHunk`, `TerminalFileDiff`, with the reason union. `web/src/api/queries.ts` gains `useTerminalChanges(portalId, enabled)` and `useTerminalFileDiff(portalId, path, enabled)` through `deviceAuth.terminalFetch`, so a paired device sends its proof. The existing `TerminalChanges` type (three counts) keeps its name; the new names avoid a clash. No component calls them in this change, so there is nothing to see. The design files are therefore not built here.

## Risks and consequences

- The list badge and the tab can disagree because of untracked files (above).
- A session started before this change has no baseline, so the list answers `no_baseline` until it is restarted or resumed. Change 10 must show the same "Files unavailable" wording or a short variant for it.
- A repository with no commit has no HEAD, so no baseline. Such sessions show `no_baseline`.
- Large untracked directories (for example a `node_modules` not in `.gitignore`) can hit the 5 s timeout or the 200-file cap. The answer is `git_failed` or `truncated`, never a hang.
- Changing the baseline on resume loses earlier commits from view (above).

## Open questions

None that block the build. Whether change 10 polls or refreshes on tool events is its own choice.
