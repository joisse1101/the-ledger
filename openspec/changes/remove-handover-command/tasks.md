# Tasks

## 1. The page

Satisfies: follow-ups-view (every requirement in this change's delta), web-dashboard (Hand over is on every session).

- [x] 1.1 In `web/src/lib/flagDialog.ts` make `choicesFor` use `claudeCallBlockReason` (design D1) and remove `handoverWay`, `HandoverWay`, `handoverCommand`, `lostPointLine`, `isTurnRunning`, `blockReason` and its two constants. In `web/src/lib/sessionActions.ts` remove the running-turn exception of `handOverOff` (D2). Verify with `flagDialog.test.ts` and `sessionActions.test.ts`: Hand over is off with "A turn is running. Wait until it ends." for Working and Working in background, and on for Your turn and Ended.
- [x] 1.2 Delete `web/src/components/sessions/HandoverCommand.tsx`. Remove the copied step, the clipboard state and the `useMeta` use from `FlagDialog.tsx`, the command parts and the `way` and `refusals` props from `FlagForm.tsx`, the hint in the empty list of `FollowUpsView.tsx`, and the `.line` and `.command` styles of `FlagDialog.module.css` when unused. Keep the shared icons and the `ConfirmDialog` props that others use. Verify with `FlagDialog.test.tsx` (Your turn goes straight to the estimate, Working shows Hand over off) and `FollowUpsView.test.tsx`, with the command's cases and stubs removed there and in `CheckpointHistory.test.tsx`.
- [x] 1.3 Restore the Working cases in `TimelineCard.test.tsx`, `SessionDialog.test.tsx` and `AllList.test.tsx`: `Hand over…` is off with its reason. Add a case to `TimelineCard.test.tsx` for a failed handover on a Working session, where Try again is off. Verify that these three files pass.
- [x] 1.4 Docs task: modified `wiki/contributing/frontend/Follow-Ups-Page.md`, modified `wiki/contributing/frontend/Sessions-Page.md`, modified `wiki/user-guide/navigating-the-ledger/Follow-Ups.md` (the row and the section for the command, step 2 of Flag something, the estimate text for Your turn, and Checked and unchecked) and modified `wiki/user-guide/navigating-the-ledger/All-Sessions.md`. Verify with `python scripts/check_docs.py`.

## 2. The backend flag

Satisfies: follow-ups-view (The flag dialog offers /handover for an open session, removed).

- [ ] 2.1 Remove `SKILL_MARKER` and `command_installed()` from `api/app/services/handover_service.py` with any import left unused, `handover_command_installed` from `api/app/routers/meta.py`, and its type from `web/src/api/types.ts` with its stub in `web/src/api/queries.test.tsx`. Remove the command's cases from `api/tests/test_meta_route.py` and add one that the answer has no `handover_command_installed`. Verify with `test_meta_route.py`, `test_mcp_tools.py` and `queries.test.tsx`; the `save_handover` cases stay unchanged and pass.
- [ ] 2.2 Docs task: modified `wiki/contributing/backend/API-Routes.md`. Verify with `python scripts/check_docs.py`.

## 3. The skill and its install

Satisfies: handover-command (every requirement, removed), installer (The /handover command is one of the extras, removed).

- [ ] 3.1 Delete `hooks/ledgerSkills/` and `api/tests/test_handover_skill.py`. Remove `-IncludeHandoverCommand` and its code from `hooks/Install-ClaudeHooks.ps1` and `hooks/Uninstall-ClaudeHooks.ps1` (design D5), and the command's cases from `api/tests/test_hook_install.py`. Verify with `test_hook_install.py`, which uses a temp profile folder: `-SkipToastHooks` alone still reports nothing to do, and the other hooks install and uninstall as before.
- [ ] 3.2 Remove from `scripts/Ledger-Common.ps1` the marker, `Get-HandoverSkillPath`, `Test-LedgerSkillFile`, `Get-HandoverSkillBlock`, the `-SkillPath` parameter, the `handover` state and its catalog row, and from `Install-Ledger.ps1` the `-HandoverCommand` switch, its help, its label and its install entry, with the `Blocked` handling when no other extra uses it. Remove the command's cases from `api/tests/test_ledger_common.py`, `test_install_ledger.py` and `test_install_release.py`. Verify with those three files: the catalog has seven extras in order and the unchanged counts match.
- [ ] 3.3 Docs task: modified `wiki/contributing/services/Hooks.md`, modified `wiki/contributing/Install-And-Release.md` (seven extras and the switch list), modified `wiki/contributing/Setup-And-Run.md` and modified `wiki/user-guide/Getting-Started.md`. Remove section 9 of `hooks/README.md` too. Verify with `python scripts/check_docs.py`.

## 4. Integration checks

- [ ] 4.1 Search for leftovers. `git grep -nE "HandoverCommand|handover_command|HandoverSkill|LedgerSkill|ledgerSkills|ledger-skill|SKILL_MARKER|handover-command" -- ":!openspec"` finds only the test of task 2.1 that the field is gone. `git grep -nE "[/]handover\b" -- ":!openspec"` finds only the `/api/sessions/{id}/handover` routes and handover file names such as `memory/handover-x.md`. Verify by reading every line that is found.
- [ ] 4.2 Hand the test task to the `test-runner` agent with the files this change touched, each suite in full: `cd api; pytest` (default temp folder), `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`. Verify every command it reports has exit code 0.

## Workflow follow-up

- After the archive, check that `openspec/specs/handover-command/` is gone and that no main spec names `/handover` other than as an API route.
- Put the upgrade text of proposal.md in the pull request's description. The user adds it to the release after tagging.
