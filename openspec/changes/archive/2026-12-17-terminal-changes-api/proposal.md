## Why

The redesigned session page (issue 144) gets a Changes tab that shows each file Claude changed as a diff, with line numbers and whether the change is committed. The tab needs data the backend does not offer yet. Today the Terminals list only carries three counts per folder (files, lines added, lines removed, from `git diff HEAD --shortstat`). There is no file list, no diff, and no record of where the session started, so "committed" cannot be told from "not yet committed". This change builds that data side only, with no visible interface, so the tab (change 10) and the missing-folder screen (change 11) can be built on a tested contract.

## What changes

- The backend records the HEAD commit of the session's folder when a portal session starts (a new session or a resume) and keeps it on the host's session record as `base_commit`.
- A new route lists the files a session changed, from that commit to the working tree: path, lines added, lines deleted, and whether the change is committed.
- A second new route returns one file's diff as numbered lines.
- Both routes sit behind the same token, device-proof and Remote-mode checks as the other terminal routes.
- Size and binary limits protect the page and the server. File contents and diffs never reach the logs.
- When the folder is gone, is not a git work tree, or has no recorded commit, the routes answer "Files unavailable" with a reason (change 11 uses the folder-gone case).
- The same contract is added to `api/app/schemas`, `web/src/api/types.ts` and `web/src/api/queries.ts`, with tests on both sides. No component uses it yet.

Covers: the backend of the Changes tab, and the "Files unavailable" result named in the issue's missing-folder slice (slice 8). It is not one of the nine numbered slices on its own; the issue lists the tab only as a design element.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-terminal`: four ADDED requirements (the starting commit, the changed-files route, the file-diff route, the limits and logging rule). No existing requirement is modified or removed. The existing requirement that the terminals list route includes per-folder change counts is left as it is (change 12 owns it).

## Impact

- `api/app/terminal_host/` (`sessions.py`, `server.py`): the session record gains `base_commit`.
- `api/app/infra/` : a new `git_changes.py` beside `git_diff.py`; `terminal_host_client.py` passes `base_commit` on start.
- `api/app/services/terminal_service.py`, `api/app/routers/terminals.py`, `api/app/schemas/terminals.py`: the two routes and their shapes.
- `web/src/api/types.ts`, `web/src/api/queries.ts`: types and two query hooks.
- `wiki/contributing/backend/API-Routes.md`, `wiki/contributing/backend/Live-Sessions-And-Prompts.md`: the new routes and the recorded commit.
- Tests: `api/tests/` (new `test_git_changes.py`, additions to `test_terminal_routes.py`, `test_terminal_host_sessions.py`, `test_terminal_host_server.py`) and `web/src/api/queries.test.tsx`.

Depends on: changes 1 to 8 in order. The data does not need their features, but they also edit `sessions.py`, `terminal_service.py` and `types.ts`, so this change is applied after them to avoid conflicts.

Unblocks: `terminal-changes-tab` (10) and `terminal-missing-worktree` (11, which reads the `folder_missing` result).
