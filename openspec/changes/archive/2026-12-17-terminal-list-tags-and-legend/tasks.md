# Tasks

## 1. Confirm the merged contracts

- [x] 1.1 Read the merged code of changes 2, 3 and 5 and write down the exact names this change relies on: the `model` key on `Session.record()`, the crashed state and `ended_by` value, the task states and the task list on the host session (`api/app/terminal_host/sessions.py`, `web/src/api/types.ts`). If a name differs from the design.md here, use the merged name and note it in the pull request.
- [x] 1.2 Check which icon components for a failed task (cross) and a finished task (tick) change 5 added in `web/src/components/icons.tsx`, and whether the rail from change 1 has its own row component or reuses the phone card.

## 2. Backend: model and task count on every row

- [x] 2.1 Add `task_count` to `Session.record()` in `api/app/terminal_host/sessions.py`: tasks running or waiting, 0 once the session has ended.
- [x] 2.2 In `api/app/services/terminal_service.py`, make `_terminal_row` set `model: None` and `task_count: 0`, and check `list_all_sessions` passes both through for portal rows.
- [x] 2.3 In `api/app/schemas/terminals.py`, make `session_row_json` default `model` to null and `task_count` to 0 on a row that lacks them.
- [x] 2.4 Tests in `api/tests/test_terminal_host_sessions.py`: `task_count` counts running and waiting, ignores finished tasks, and is 0 after the session ends.
- [x] 2.5 Tests in `api/tests/test_terminal_routes.py`: a portal row reports `model` and `task_count`; a row with no model reports null; a console terminal row reports null and 0; the list still returns when a folder is not a git work tree.

## 3. Frontend: types, row model and crashed status

- [x] 3.1 Add `model: string | null` and `task_count: number` to `PortalTerminalRow` and `ExternalTerminalRow` in `web/src/api/types.ts`.
- [x] 3.2 In `web/src/lib/terminalRows.ts`, add `crashed` to `SessionStatus`, `model` and `taskCount` to `SessionRow`, and set them in `buildSessionRows` (crashed from change 3's `ended_by`; taskCount 0 for ended and crashed). Make `activityOf` say "Crashed" for a crashed row.
- [x] 3.3 Tests in `web/src/lib/terminalRows.test.ts`: the model and task fields, crashed versus ended, an ended row with no `ended_by`, a starting row in "Working".

## 4. Frontend: tags, shapes and groups

- [x] 4.1 Build from the design files in `.scratch/terminals-session-design/` (`TerminalsPhone.dc.html`, the rail rows of `Terminals.dc.html` and `SessionTablet.dc.html`): reuse their markup and styles where they fit, otherwise translate them into the existing components and CSS modules.
- [x] 4.2 Add a triangle shape for `crashed` to `StatusDot.tsx` and `StatusDot.module.css`, and "Crashed" to `STATUS_WORD`.
- [x] 4.3 Extract the tag row of `PhoneSessionList.tsx` into one component and add the model tag and the "1 task" / "N tasks" tag with the rules in the spec (no model tag when unknown, no task tag at zero or on an ended or crashed row). Name each tag for screen readers.
- [x] 4.4 Use the same tag component in the rail row from change 1, with the same groups and the same ended and crashed rows (Resume on both).
- [x] 4.5 Put crashed rows in "Idle and ended" and a starting row in "Working" in the group table of `PhoneSessionList.tsx`.

## 5. Frontend: legend and empty state

- [x] 5.1 Rewrite `IconLegend.tsx` to the design's order and wording: "Filled dot: waiting for you", "Spinning ring: working or starting", "Empty ring: idle", "Square: ended", "Triangle: crashed", branch or worktree, model, background tasks, cross and tick, lines added and removed, the four names from `MODE_OPTIONS`, "Runs on the PC". Rename the bolt entry and its card label to "Relayed prompts approved automatically".
- [x] 5.2 Add `CrossIcon` and `CheckIcon` to `web/src/components/icons.tsx` only if task 1.2 found none, and a model icon and a tasks icon for the two new legend entries.
- [x] 5.3 In `web/src/pages/TerminalsPage.tsx`, replace "No sessions to show." on the phone with the "No terminals yet" block (sentence plus "New session" button), and place change 4's limit banner above the groups and the empty state without hiding them.
- [x] 5.4 Tests in `web/src/pages/TerminalsPage.test.tsx`: model and task tags (singular and plural), no tags when unknown, crashed card and rail row, all five dot shapes, the legend's entries in order, open and close with `aria-expanded`, the empty state, the limit banner with sessions listed.

## 6. Documentation

- [x] 6.1 Update `wiki/contributing/backend/API-Routes.md` (the row fields near the `changes` paragraph: `model`, `task_count`) and `wiki/contributing/frontend/Terminals-Page.md` (the `SessionRow` fields, tags, crashed status, legend list, empty state, rail rows), then run `python scripts/check_docs.py` from the repo root.

## 7. Review and tests

- [x] 7.1 Run the `ui-reviewer` agent against the files in `.scratch/terminals-session-design/` at the widths this change touches (a phone width, a tablet width and a desktop width for the rail) and fix what it finds.
- [x] 7.2 Run the Python tests: `cd api; pytest` (full run, default temp folder).
- [x] 7.3 Then run the web tests: `cd web; npm test`.
- [x] 7.4 Then run the build: `cd web; npm run build`.
