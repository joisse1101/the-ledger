# Tasks

## 1. Check what a failed start looks like today

- [x] 1.1 Read `terminal_service.start_session`, `terminal_target_service.create_worktree` and `SessionManager._launch`, then write in design.md (Decisions, "Reasons are mapped") what the route answers for a vanished folder, a taken worktree name and the limit (status and message). Done when design.md names all three answers.
- [x] 1.2 In the Claude Agent SDK at the pinned version (api/requirements.txt), confirm `ClaudeAgentOptions.permission_mode` accepts `default`, `acceptEdits`, `plan` and `bypassPermissions` at connect time, and that `bypassPermissions` works with the existing allow-bypass flag. Done when a short note in design.md says so, or names the fallback (start in `default`, then call `set_permission_mode` after connect).

## 2. Backend: counts, permission mode, failure reasons

- [x] 2.1 `api/app/routers/terminals.py` and `terminal_service.py`: return `{sessions, running, max_running}` from `GET /api/terminals`, counting running portal sessions with the definition the refusal uses. Test in `api/tests` for counts, an ended session, and a session outside the portal.
- [x] 2.2 `api/app/schemas/terminals.py`: add optional `permission_mode` to `StartBody`, validated against `PERMISSION_MODES`; unknown value gives 422. Test accepted values and the refusal.
- [x] 2.3 `terminal_service.start_session`: refuse `bypassPermissions` for any caller but `local` before anything starts; pass `permission_mode` through `_begin` and `_start_in` to the host. Test local accepted, paired device refused (no session, no worktree created), continue plus mode.
- [x] 2.4 `api/app/terminal_host/server.py` (`_dispatch`, a `_permission_mode` parser) and `sessions.py` (`SessionManager.start`, `_launch`): accept `permission_mode`, validate, set it on `ClaudeAgentOptions` and on `Session.permission_mode` from the start. Test with the fake SDK client that the option reaches it, and that an unknown value is a bad request.
- [x] 2.5 Add a stable `reason` key (`folder_missing`, `worktree_exists`, `limit`) to the error body of those three start failures, text unchanged, and add an explicit folder-exists check before the host is called if task 1.1 found none. Test each reason.
- [x] 2.6 Frontend contract in `web/src/api/types.ts` and `queries.ts`: list response type with `running`, `max_running`; `StartTerminalRequest.permission_mode`; the error `reason`. Vitest for the query parsing.

## 3. Settings anchor and mode names

- [x] 3.1 `web/src/pages/SettingsPage.tsx`: make the Terminals section the target of `#terminals` (id on the section, scroll on load when the fragment is present). Test in `SettingsPage.test.tsx`.
- [x] 3.2 Rename "Ask nothing" to "Auto-approve" in `ModePicker.tsx`, `ModeIcon.tsx` and tests, keeping the PC-only rule and the description "Nothing asks first. Available on this PC only." Test that a phone is not offered it and the picker button reads "Auto-approve".

## 4. The limit in the page

- [x] 4.1 Build from the design files in `.scratch/terminals-session-design/` (`TerminalStates.dc.html` frame 6, `Terminals.dc.html`, `TerminalsPhone.dc.html`), reusing markup where it fits and translating it into the page's components and CSS modules. Done when the limit line sits where the designs put it.
- [x] 4.2 `TerminalsPage.tsx`: show "N of M sessions running on this PC", or at the limit the limit sentence, with "Change the limit in Settings" (link to `/settings#terminals`) on the PC only; disable "New session". Tests for below, at limit on PC, at limit on a paired device, and ending a session.
- [x] 4.3 Disable Resume with the limit sentence as its reason in the Terminals list rows and in the Manage Sessions Resume icon (`web/src/components/sessions/AllList.tsx`, `ResumeDialog` flow); folder-gone keeps its reason first; a disabled control sends nothing. Tests on both pages.

## 5. New session dialog, pending row, failed start

- [x] 5.1 Rebuild the start form in `TerminalsPage.tsx` and `NewSessionSheet.tsx` as the dialog of the design: Project, Worktree (Project folder, existing, "+ new..."), "Ask before" with four modes, Cancel and Start; remove the New/Continue selector; hide Auto-approve off the PC. Tests for the fields, defaults and the request body (`mode` new plus `permission_mode`).
- [x] 5.2 Add the pending row: on Start, close the dialog and show a "Starting..." row with a spinner and Cancel; on success replace it and open the conversation; Cancel aborts and, if the answer arrives later, ends that session. Tests with a delayed mock answer for success, cancel before the answer, cancel after.
- [x] 5.3 Add the failed-start state: remove the row, reopen the dialog with the same choices, one sentence ("That folder no longer exists", "Couldn't make the worktree. That name is taken.", the limit sentence, or the server's message), and "Try again". Tests for each reason and a retry with a changed project.
- [x] 5.4 Run the `ui-reviewer` agent against the designs in `.scratch/terminals-session-design/` at 390, 768 and 1280 px for the dialog, the sheet, the limit line and the starting row; fix what it reports.

## 6. Docs

- [x] 6.1 Update the wiki pages for the Terminals page (`wiki/contributing/frontend/Terminals-Page.md`), the routes (`wiki/contributing/backend/API-Routes.md`: list counts, `permission_mode`) and `wiki/contributing/backend/Live-Sessions-And-Prompts.md` (the mode names, and how Auto-approve differs from the relayed-prompt switch); run `python scripts/check_docs.py` and fix what it flags.

## 7. Tests

- [x] 7.1 `cd api; pytest` (the full run, default temp folder). Done when it passes.
- [x] 7.2 `cd web; npm test`, then `cd web; npm run build`, one after the other. Done when both pass.
