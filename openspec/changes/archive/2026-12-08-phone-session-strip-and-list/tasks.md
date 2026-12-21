# Tasks

## 1. Backend: line counts and mode on list rows

- [x] 1.1 Add a git helper in `api/app/infra/` that returns files changed, lines added and removed from `git diff HEAD --shortstat` for a folder, with a 5 s timeout and `None` on a non-git folder, a failure or a timeout. Verify with a pytest on a temp git repo (made under pytest's own temp folder) with an edit, a clean tree, a non-git folder and a forced timeout.
- [x] 1.2 In `terminal_service.list_all_sessions`, add `changes` to every row from the helper, cached per folder for 15 s (injectable clock), and make sure portal rows keep `permission_mode`. Verify with tests: two lists within 15 s run git once; after 15 s it runs again; a git failure still returns the list.
- [x] 1.3 Update `schemas/terminals.py` and `wiki/contributing/backend/API-Routes.md` for the new row fields. Verify with `python scripts/check_docs.py` and the existing terminals route tests still passing.

## 2. Frontend: shared row model and types

- [x] 2.1 Add `git_branch` to `LiveSession` and `permission_mode` and `changes` to `TerminalRow` in `web/src/api/types.ts`. Verify with `npm run build`.
- [x] 2.2 Write `web/src/lib/terminalRows.ts`, which joins terminals rows with live items into one row each (name, status, activity text, age, branch, mode, on-PC, changes) and counts sessions that wait. Verify with `terminalRows.test.ts`: needs-you from a pending decision, working, idle, ended, a row with no live match falling back to its start or end time, and the waiting count.

## 3. Phone session header, strip and switcher

- [x] 3.1 Rework the narrow header in `TerminalViewPage`: back arrow, name, `branch · mode` second line, and the switch button with its badge and accessible name. Verify with `TerminalViewPage.test.tsx` cases for N waiting, none waiting and unknown branch.
- [x] 3.2 Add the "Your terminals" strip component: chips with status dot and name, current one marked, measured fit, a "…" chip naming the hidden count and linking to `/terminals`, no sideways scroll. Verify with a component test (chip tap switches session, overflow count, dot shapes differ).
- [x] 3.3 Add the "Your terminals" bottom sheet opened by the switch button: a row per session (dot, name, activity, status word), picking a row opens that session, and an "All terminals and new session" button. Verify with a component test (row pick, button link, Escape closes, fallback time with no live data).
- [x] 3.4 Document the strip, sheet and row model in `wiki/contributing/frontend/Terminals-Page.md`. Verify with `python scripts/check_docs.py`.

## 4. Quick replies

- [x] 4.1 Add the "Quick replies" row to `MessageBox` on a narrow screen: Continue, Summarize, Run the tests and "/ Commands". Text chips fill the box without sending; all are disabled with the box. Verify with `MessageBox`/`SessionDock` tests (fill not send, slash chip types "/", disabled when the session exited).

## 5. Phone Terminals list

- [x] 5.1 Build the phone list: groups "Needs you", "Working", "Idle and ended", and the card with dot, name, age, activity line and the icon tags (branch, +/- counts, mode, PC), plus Resume on ended rows. Verify with `TerminalsPage.test.tsx` cases for each group, a card with no changes (no +/- tag), accessible names on the tags, and Resume still going through the resume flow.
- [x] 5.2 Add the "What the icons mean" button and legend listing every indicator. Verify with a test that it toggles and lists each indicator.
- [x] 5.3 Move the start form into a "New session" bottom sheet on the phone, keeping the form's behaviour and errors. Verify with the existing start-form tests run at a narrow width, plus Cancel closing without starting.
- [x] 5.4 Update `wiki/contributing/frontend/Terminals-Page.md` for the list and sheet, and merge the spec delta into `openspec/specs/browser-terminal/spec.md` at archive. Verify with `python scripts/check_docs.py` and `openspec validate phone-session-strip-and-list --strict`.

## 6. Check against the boards and run the suites

- [x] 6.1 Build a small FastAPI mock under `.scratch/` that serves `/api/terminals`, `/api/live`, history and the socket with fixture sessions covering needs-you, working, idle and ended, and point `npm run dev` at it with `BACKEND_PORT`. Verify by loading the list and a session in the browser against the mock only, never real sessions.
- [x] 6.2 Have an agent compare the running app at 390 x 844 with the `SessionPhone` and `SessionsListPhone` boards (local copies in `.scratch/boards/`), using `/playwright-cli` or the built-in browser, covering the header, strip, switch sheet, quick replies, list cards, legend and new-session sheet, and report each difference. Verify by a written list of differences, each fixed or explained, and screenshots saved under `.scratch/`.
- [x] 6.3 Fix every difference from 6.2 and have the agent re-check those screens. Verify by a second report with none left, or each remaining one named and accepted by the user.
- [x] 6.4 Run the suites one at a time: `cd web; npm run build`, then `cd web; npm test`, then `cd api; pytest` on pytest's default temp folder (about 28 minutes), then `python scripts/check_docs.py`. Verify each exits 0.

## Workflow follow-up

- Archive with `/opsx:archive` once the PR is merged, so the spec delta joins `browser-terminal`.
