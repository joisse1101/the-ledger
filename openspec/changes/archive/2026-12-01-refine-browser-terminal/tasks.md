# Tasks

## 1. Spike: how resume and continue treat the session id

- [x] 1.1 Find out what session id `claude --continue` and `claude --resume <id>` report in `~/.claude/sessions/<pid>.json` (same id, new id, or forked) and whether `--session-id` is accepted beside them. Use `claude --help` first; any real run needs the user's go-ahead because it writes a transcript under `~/.claude`, and must start in a throwaway folder under `.scratch/`. Verify by writing the answer into design.md's "Linking a terminal to its Live entry" decision (id, process or folder matching).

## 2. Start modes in the host and backend

- [x] 2.1 In `api/app/terminal_host/sessions.py`, build argv per mode (`new`, `continue`, `resume` with or without an id), always keeping `--settings`. Verify with new cases in `api/tests/test_terminal_host_sessions.py`, one per mode, using the existing fakes.
- [x] 2.2 Add a protocol number to the host info file and make the host client refuse a non-`new` start against a host without it. Verify with a client test using `fake_terminal_host_client.py`.
- [x] 2.3 Add `mode` (default `new`) to `StartBody` in `schemas/terminals.py` and pass it through `terminal_service.start_session`; an unknown mode is refused and `extra="forbid"` still rejects a path. Verify in `api/tests/test_terminal_routes.py`, including the four-session limit in continue and resume modes.
- [x] 2.4 Make the Live link follow the spike's result (task 1.1), in one function used by `routers/live.py` and the terminals list. Verify with a test that a resumed portal session shows `terminal_id` in the Live list.

## 3. Create a worktree

- [x] 3.1 Add an `infra` wrapper that runs `git -C <root> worktree add <path> -b <branch>` as an argument list with a timeout and returns git's message on failure. Verify with tests against a throwaway repo built under `.scratch/` (never the real repo), including a failing add.
- [x] 3.2 Add the service rules: name and type whitelist, folder and branch already exist, `.trees` not a recognized folder, root taken from the project's repo group (including a project that is itself a worktree). Verify with unit tests for each refusal in `api/tests/` next to the target-service tests.
- [x] 3.3 Accept `new_worktree {name, type}` in the start body (target is then the project), create it, then start the session in it; keep the worktree and name its path if the start fails. Verify in `test_terminal_routes.py` for success, invalid name, existing folder and git failure.

## 4. All live sessions and recently ended ones

- [x] 4.1 Add the pure in-memory session memory in `api/app/domain/` (record while live, mark ended with a time, drop after ten minutes) and wire it to `LiveSnapshot` refresh in `deps`. Verify with unit tests using an injected clock: seen then gone, dropped after ten minutes, restart forgets.
- [x] 4.2 Merge portal sessions, non-portal live sessions and remembered ended ones in the terminals list, adding `origin`, `session_id`, `folder_exists`, and no exit code for terminal rows; portal rows keep their fields. Verify in `test_terminal_routes.py` that an old-shape client still gets portal rows unchanged and that a portal session is not listed twice.

## 5. Resume a listed session

- [x] 5.1 Add `POST /api/terminals/resume {session_id}`: look up the folder from the live snapshot or transcript row, require it to equal or sit inside a current start target, start `claude --resume <id>` there with the guard root of the containing project. Verify in `test_terminal_routes.py`: ended session in a worktree, subfolder session, folder outside the targets, folder gone, limit reached.
- [x] 5.2 Update the `browser-terminal` guard tests so the guard hook is set for resume and continue starts. Verify with a case in `test_terminal_guard.py` or the host session tests.

## 6. Frontend

- [x] 6.1 Mirror the new JSON in `web/src/api/types.ts` and add start-with-mode, create-worktree and resume hooks in `web/src/api/queries.ts`. Verify with `npm run build` and tests in `queries.test.tsx`.
- [x] 6.2 Rebuild the start form in `TerminalsPage.tsx`: Project, Worktree (existing plus "+ new…" with name and type) and Mode. Verify in `TerminalsPage.test.tsx`: each mode sends the right body, new-worktree fields show only for "+ new…", the limit and git error messages appear.
- [x] 6.3 Show terminal-started and ended rows, with Open only on running portal rows and Resume on exited rows and running terminal rows (confirmation dialog for the latter, disabled with a reason when the folder is gone). Verify in `TerminalsPage.test.tsx`.
- [x] 6.4 Show Resume in `LiveControl.tsx` for a live item without `terminal_id`. Verify in `LiveControl.test.tsx` that the button appears only then and the existing "Open terminal" case still passes.

## 7. Docs

- [x] 7.1 Update `wiki/contributing/frontend/Terminals-Page.md`, `wiki/contributing/backend/API-Routes.md` and `wiki/User-Guide/Terminals.md`, and the terminals routes in `wiki/contributing/backend/Live-Sessions-And-Prompts.md` if its linking text changed. Verify with `python scripts/check_docs.py` from the repo root.

## 8. Integration

- [x] 8.1 Run `cd api; pytest`, `cd api; pytest ../scripts/tests`, `cd web; npm test` and `cd web; npm run build`, all on mock data only. Verify every command exits 0.

## Workflow follow-up

- Archive the change after review, then confirm `openspec/specs/browser-terminal/spec.md` carries the merged requirements.
