## 1. Verify the SDK facts

- [x] 1.1 In a real session (or by reading the pinned SDK source in `api/.venv`), check which of the init message data, `get_server_info()` and `AssistantMessage` carry the model name before the first reply, and write the result in a code comment above `Session._on_model`; if none does before the first reply, keep the model null until then (spec already allows it)
- [x] 1.2 Check that `message_to_dict` output for an `AssistantMessage` includes `model`, and that a `SystemMessage` init's `data` includes `model`; verify by a unit test that feeds both through `Session.on_message`

## 2. Host: model and worktree

- [x] 2.1 Add `model: Optional[str]` to `Session` in `api/app/terminal_host/sessions.py`; set it from the init data and from `AssistantMessage.model`; broadcast a status frame only when the value changes
- [x] 2.2 Add an optional `worktree` field to `SessionTarget` and parse it in `server._parse_target`; add `model` and `worktree` to `Session.record()` and `Session.status_frame()`
- [x] 2.3 In `terminal_service._start_in`, add `worktree` to the start mapping using a new helper `worktree_name(target, folders)` in `api/app/domain/start_targets.py` (`parse_worktree` on the path, falling back to the path's last part when `target.kind == "worktree"`, None for a project); make sure resume passes the containing target's kind
- [x] 2.4 Add `model` and `worktree` to the session JSON shape in `api/app/schemas/terminals.py` if the row shape lists fields; check `session_row_json` and `terminal_host_client.py` pass them through
- [x] 2.5 Add tests in `api/tests/test_terminal_host_sessions.py`, `test_terminal_host_server.py` and `test_terminal_routes.py` (using `terminal_host_fakes.py`): model null at start, set from init, updated from a reply, no frame when unchanged; worktree name for a worktree target and null for a project; a late viewer's first status frame carries both; the list route row carries both; a start mapping without `worktree` (old backend) still parses
- [x] 2.6 Add a unit test for `worktree_name` in the domain tests (configured folder, built-in `.claude/worktrees`, project, subfolder of a worktree)

## 3. Frontend contract

- [x] 3.1 Add `model: string | null` and `worktree: string | null` to `TerminalSession` and `PortalTerminalRow` in `web/src/api/types.ts` and to the `status` variant of `TerminalFrame`; read them in `parseTerminalFrame` (`terminalSocket.ts`, missing means null)
- [x] 3.2 Add `model` and `worktree` to `SessionInfo` and `NO_SESSION` in `web/src/hooks/useTerminalSession.ts` and set them from the status frame
- [x] 3.3 Add `web/src/lib/modelName.ts` (readable name from an id by family and version pattern, id unchanged otherwise) with `modelName.test.ts`
- [x] 3.4 Add tests for the new frame fields in the socket parsing test and the hook test (status with fields, status without them)

## 4. Header, details sheet and strip

- [x] 4.1 Build from the design files in `.scratch/terminals-session-design/` (`Terminals.dc.html`, `SessionTablet.dc.html`, `TerminalPhone.dc.html`): reuse the markup and CSS where they fit, otherwise translate into the codebase's components
- [x] 4.2 Add `web/src/components/terminals/SessionHeader.tsx` (and CSS module): wide form with the `branch · Running on the PC · started HH:MM` line, Model chip, Worktree chip ("Project folder" when none) and folder path; phone form with back arrow, `worktree · model`, info button named "Session details: folder, worktree, model" and the switch button; use the socket value first and the list row value second; replace the inline header in `TerminalViewPage.tsx`
- [x] 4.3 Add `SessionDetailsSheet.tsx` (title "Session details"; Folder, Worktree, Branch, Model, Ask before, Running; rows without a value left out; closes from the backdrop and returns focus to the info button), reusing the sheet pattern of `SessionSheet.tsx`
- [x] 4.4 Rewrite `SessionStrip.tsx` to show two chips (the open session always included, the first listed session otherwise) and the "…" chip named "N more terminals. Open the terminals list"; remove the width measurement code; keep hiding the strip for a single session
- [x] 4.5 Change `MessageBox.tsx` to take `showQuickReplies` instead of `narrow`, pass `session.state === "idle"` from `SessionDock.tsx`/`TerminalViewPage.tsx`, and hide (not disable) the row otherwise
- [x] 4.6 Add or update tests: `SessionHeader` (wide and phone, model unknown, no worktree, no branch), `SessionDetailsSheet`, `SessionStrip.test.tsx` (two chips, open session deep in the list, two sessions, six sessions), `SessionDock.test.tsx` (quick replies on a wide screen when Idle, hidden when Working, Ended), and `TerminalViewPage.test.tsx` (header from the row before the socket status, then from the status frame)

## 5. Docs and design review

- [x] 5.1 Update `wiki/contributing/frontend/Terminals-Page.md` (header, details sheet, strip, quick replies, new status fields), `wiki/contributing/backend/Live-Sessions-And-Prompts.md` (record and status frame fields) and `wiki/User-Guide/Terminals.md`; run `python scripts/check_docs.py` from the repo root and fix what it reports
- [x] 5.2 Run the `ui-reviewer` agent against the files in `.scratch/terminals-session-design/` at the widths this change touches (390 px phone, tablet, 1440 px desktop), fix the differences it reports and record any kept deviation in design.md

## 6. Tests

- [x] 6.1 Run `cd api; pytest` (the full suite, default temp folder, not `--basetemp`)
- [x] 6.2 Run `cd web; npm test`, then `cd web; npm run build`, one at a time after the API suite has finished
