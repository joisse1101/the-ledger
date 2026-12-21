# Tasks

## 1. Backend: one Live item per session id

- [x] 1.1 In `api/app/domain/live_snapshot.py`, merge the loaded sessions by session id in `_ensure_fresh`: keep the latest `updated_at` (ties: later `started_at`, then higher pid), keep the newest-first order, and feed the merged list to the items, `_cwds` and `on_refresh`. Verify with new cases in `api/tests/domain/test_live_snapshot.py`: two entries with one id give one item, the newer entry's fields win, and `on_refresh` sees one record.
- [x] 1.2 Add `pids` to each Live item (winner first; `pid` unchanged). Verify in `api/tests/domain/test_live_snapshot.py` that a merged item lists both process ids and a single-process item lists one.
- [x] 1.3 In `api/app/domain/terminal_link.py`, link an item when any process in `pids` (falling back to `pid`) descends from a running portal session; an exact session-id match still wins. Verify with new cases in `api/tests/test_terminal_link.py`: a merged item whose second pid sits under a portal process gets that terminal id.
- [x] 1.4 Add a `/api/live` route test in `api/tests/test_terminal_routes.py` with two registry entries sharing a session id, one under a portal process: the response holds one item with `terminal_id` set and both pids. Verify with `cd api; pytest tests/domain/test_live_snapshot.py tests/test_terminal_link.py tests/test_terminal_routes.py`.
- [x] 1.5 Document the merge and `pids` in `wiki/contributing/backend/Live-Sessions-And-Prompts.md` and the `/api/live` shape in `wiki/contributing/backend/API-Routes.md`. Verify with `python scripts/check_docs.py`.

## 2. Frontend: Live list shows each session once

- [x] 2.1 Add `pids: number[]` to `LiveSession` in `web/src/api/types.ts`, and give `useLive` in `web/src/api/queries.ts` a `select` that keeps the first item per session id. Verify with a case in `web/src/api/queries.test.tsx` where a response with a repeated id yields one session.
- [x] 2.2 Make the Process ID column in `web/src/components/sessions/LiveList.tsx` show every id in `pids` (falling back to `pid`). Verify with a case in `web/src/components/sessions/LiveList.test.tsx` that a session with two pids shows both.
- [x] 2.3 Describe the one-row-per-session rule and the Process ID column in `wiki/contributing/frontend/Sessions-Page.md`. Verify with `cd web; npm test`, `cd web; npm run build` and `python scripts/check_docs.py`.

## 3. Continue warns when a session runs in the folder

- [x] 3.1 Add `has_live_session` to each `/api/terminals/targets` item: true when a live session's folder equals the target's path after `os.path.normcase(os.path.normpath(...))`. Pass the live folders from the snapshot through `terminal_service` into `target_json` in `api/app/schemas/terminals.py`. Verify with cases in `api/tests/test_terminal_routes.py`: true for a target with a live session in its folder (case and slash differences included), false otherwise.
- [x] 3.2 Add `has_live_session` to `TerminalTarget` in `web/src/api/types.ts`. In `web/src/pages/TerminalsPage.tsx`, when the mode is Continue and the chosen target has the flag, open `ConfirmDialog` with a warning like Resume's and start only on confirm. Verify with cases in `web/src/pages/TerminalsPage.test.tsx`: the warning shows and confirm starts; cancel starts nothing; no warning without the flag; no warning in New or Resume mode.
- [x] 3.3 Document the targets field in `wiki/contributing/backend/API-Routes.md`, and the Continue warning in `wiki/contributing/frontend/Terminals-Page.md` and `wiki/User-Guide/Terminals.md`. Verify with `python scripts/check_docs.py`.

## 4. Integration check

- [x] 4.1 Run the full suites and confirm each exits 0: `cd api; pytest`, `cd web; npm test`, `cd web; npm run build`, `python scripts/check_docs.py`, and `openspec validate fix-duplicate-live-sessions --strict`.

## Workflow follow-up

- On the PC, start a session in your own terminal, continue it from the Terminals page, and approve a prompt on the Live page: the session shows once with both process ids and an Open terminal button.
- Archive the change after review, syncing the spec deltas into `openspec/specs/`.
