# Tasks

## 1. Saving and the pickup rule

Satisfies: mcp-server (every requirement in this change's delta), follow-ups (A handover saved during a turn does not close itself).

- [x] 1.1 Load `jois-data-model-principles` with its SQLite reference and add `handovers.source` as design D4 says. Verify with `api/tests/repositories/test_session_log_store.py`: an existing store keeps its rows with source `ledger`, a bad value is refused, and a second start changes nothing. Then dispatch the `data-model-reviewer` agent in the foreground (`run_in_background: false`) and fix or answer each finding in design.md.
- [x] 1.2 Fill the message count after the turn in `reconcile`. Verify with `api/tests/services/test_follow_up_pickup.py`: saved while working, the turn ends, a later message, the process gone at once, and a prompt used during the turn.
- [x] 1.3 Add `save_handover` to `api/app/mcp/tools.py` with its service function in `handover_service.py`, sharing the caller checks with `log_checkpoint`. Verify with `api/tests/test_mcp_tools.py` in a temp home: saved, saved again, remote, another session, not live, a path, `..`, a link that leads out, missing, empty and too long files, and that no Claude run starts.
- [x] 1.4 Docs task: modified `wiki/contributing/backend/MCP-Server.md`, modified `wiki/contributing/backend/Live-Sessions-And-Prompts.md` and modified `wiki/user-guide/additional-services/MCP-Server.md`. Verify with `python scripts/check_docs.py`.

## 2. The command and its install

Satisfies: handover-command (every requirement), installer.

- [x] 2.1 Write `hooks/ledgerSkills/handover/SKILL.md` as design D1 and D2 say, with the replies of `followups-command-default-desktop.dc.html`. Verify with a test in `api/tests/` that reads the file: the marker line, `disable-model-invocation: true`, `${CLAUDE_SESSION_ID}`, `$ARGUMENTS` and the tool's name.
- [x] 2.2 Add the extra to `hooks/Install-ClaudeHooks.ps1`, `hooks/Uninstall-ClaudeHooks.ps1` and `Install-Ledger.ps1` (checklist text, switch, detection), and to the release package if it lists files. Verify with the project's existing installer tests extended for this extra, run against a temp profile folder: install, reinstall, remove, and a `handover` skill of the user's own that stays.
- [x] 2.3 Docs task: modified `wiki/contributing/services/Hooks.md` and modified `wiki/contributing/Setup-And-Run.md`. Verify with `python scripts/check_docs.py`.

## 3. The page

Satisfies: follow-ups-view (every requirement in this change's delta).

- [x] 3.1 Say in `GET /api/meta` whether the command is installed. Verify with its route test in a temp home: the Ledger's file, no file, and a file that is not the Ledger's.
- [x] 3.2 Make sure `.scratch/follow-ups-design/` holds the design files of GitHub issue #173. Add frames 19, 20, 30 and 31 of `FlagIssue.dc.html` to `FlagDialog.tsx` and the `/handover` line to the empty list. Verify with `FlagDialog.test.tsx` and `FollowUpsView.test.tsx`: open, Working, Ended, needs an answer, not installed, and copied.
- [x] 3.3 Docs task: modified `wiki/user-guide/navigating-the-ledger/Follow-Ups.md`. Verify with `python scripts/check_docs.py`.

## 4. Integration checks

- [ ] 4.1 Hand the test task to the `test-runner` agent with the files this change touched, each suite in full: `cd api; pytest` (default temp folder), `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`. Verify every command it reports has exit code 0.
- [ ] 4.2 Run the app on mock data under `.scratch/` and dispatch the `ui-reviewer` agent against `FlagIssue.dc.html` (frames 19, 20, 30, 31) and frame 2 of `followups-command-default-desktop.dc.html` at 1440 px, and of its `-mobile` version at 390 x 844. Compare the replies in frames 1 and 3 with the text of the skill file. Verify each reported difference is fixed or recorded in design.md.
- [ ] 4.3 Walk through the skill's steps on a mock project in a temp home, with the MCP endpoint of a backend on mock data: saved, Ledger stopped, saved again. Do not install the skill in the real user profile. Record in design.md, as not checked, whether Claude Code holds a custom skill until the turn ends, unless the user tests it.
