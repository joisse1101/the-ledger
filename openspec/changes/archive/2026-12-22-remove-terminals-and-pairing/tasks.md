# Tasks

Each numbered group is one commit-sized concern. Run no test between groups; group 8 is the only gate. Specs: the delta files in `specs/` name the requirements each group satisfies.

## 1. Backend: remove the session host, terminals and device pairing

Satisfies: browser-terminal (all removed), device-pairing (all removed), network-access (terminal socket, tickets, gateway route removed).

- [x] 1.1 Delete `api/app/terminal_host/`, `infra/terminal_host_client.py`, `core/terminal_host.py`, `core/terminal_settings.py`, `terminal_guard.py`, `domain/terminal_connections.py`, `domain/terminal_tickets.py`, `domain/device_pairing.py`, `domain/new_worktree.py`, `infra/git_changes.py`, `repositories/device_store.py`, `routers/terminals.py`, `routers/terminal_relay.py`, `routers/devices.py`, `schemas/terminals.py`, `schemas/devices.py`, `services/terminal_service.py`, `services/device_service.py`. Verify: `git ls-files api/app | grep -E "terminal_host|terminal_guard|device_|terminals\.py|terminal_relay"` lists only files that tasks 1.2 to 1.4 still edit.
- [x] 1.2 Edit `main.py` (routers tuple, `connect_device_events`), `deps.py` (pairing, host, tickets, connections; `end_remote_session`), `core/security.py` (terminal socket regex and `_allows_websocket` branch), `routers/live.py` (portal sessions, `terminal_id`), `domain/session_memory.py` and `domain/live_snapshot.py` (`terminal_id`, `note_terminal`, the host import). Verify: `python -c "import app.main"` from `api/` succeeds with the venv interpreter.
- [x] 1.3 Make auto-approve PC-only: `routers/auto_approve.py` returns 403 for a non-local request and drops the device header; `services/auto_approve_service.py` drops `caller` and owner; `services/prompt_service.py` drops `device_names` and `auto_approve_by` and the session-host check in `auto_approve_available`; `domain/pending_decisions.py` drops the owner and `portal` flag; `routers/decisions.py` and `schemas/decisions.py` drop portal registration. Verify: updated tests in 1.7 cover a local switch, a remote token request refused, and a relayed prompt still registered.
- [x] 1.4 Remove the session limit: `routers/settings.py`, `schemas/settings.py`, `services/settings_service.py`, `repositories/settings_store.py`, `core/terminal_settings.py` references. Verify: loading a settings file that still holds `terminal_max_sessions` succeeds and the key is ignored (test).
- [x] 1.5 Remove `resume-from-handover` and `start-session` routes (`routers/session_log.py`, `schemas/session_log.py`) and `start_session`/`link_started_sessions` from `services/issue_service.py`; `GET /api/issues` no longer calls the linker. Leave the `portal_starts` store functions and table untouched. Verify: `grep -rn "terminal_service\|start_session\|resume_from_handover" api/app` finds nothing.
- [x] 1.6 Remove `claude-agent-sdk` from `api/requirements.txt` after `grep -rn "claude_agent_sdk\|websockets" api/app` shows no remaining import; keep `websockets` if anything else imports it. Verify: `test_runtime_requirements.py` passes in the final run.
- [x] 1.7 Delete the tests of removed code (`test_terminal_*`, `test_device_*`, `test_stop_terminal_host.py`, `fake_terminal_host_client.py`, `terminal_host_fakes.py`, `repositories/test_session_terminals.py`) and update the tests that touch removed parts (`conftest.py`, `test_layers.py`, `test_session_log_routes.py`, `test_issue_actions.py`, `test_handover_routes.py`, `test_auto_approve_routes.py`, `services/test_auto_approve_service.py`, `test_settings_routes.py`, `repositories/test_settings_store.py`, `services/test_settings_service.py`, `domain/test_pending_decisions.py`, `domain/test_session_memory.py`, `core/test_security.py`, `test_mcp_endpoint.py`, `test_mcp_key_routes.py`). Add a security test: a remote request with the access token and no device header still reaches a data route. Verify: the changed files import cleanly (`python -m pytest --collect-only` on them, no test run).
- [x] 1.8 Docs task: modified wiki/contributing/backend/API-Routes.md, wiki/contributing/backend/Logging.md, wiki/contributing/backend/Live-Sessions-And-Prompts.md, wiki/contributing/backend/Security.md, wiki/contributing/backend/Data-Layer.md, wiki/contributing/backend/MCP-Server.md. Remove terminal and device routes, log events, tickets and the session host; describe PC-only auto-approve. Verify: `python scripts/check_docs.py` passes.

## 2. Backend: repo targets, focus chain removal and folder fields

Satisfies: web-dashboard (Copy resume command is disabled when the folder is gone), session-lineage (removed), network-access (focus removed).

- [x] 2.1 Delete `services/terminal_focus_service.py`, `repositories/session_terminals.py`, `infra/window_focus.py`, `session_terminals_path` in `repositories/db/paths.py`, the `focus-terminal` route in `routers/sessions.py`, and their tests (`test_terminal_focus_routes.py`, window focus tests). Keep `open-repo`. Verify: `grep -rn "focus_terminal\|session_terminals\|window_focus" api` finds nothing.
- [x] 2.2 Rename `services/terminal_target_service.py` to `services/repo_target_service.py` and `domain/start_targets.py` to `domain/repo_targets.py`, keeping only the repo list that Write an issue needs; delete worktree creation, start modes and guard roots. Serve it as `GET /api/repo-targets` (new small router) and point `issue_service.write_issue` at it. Verify: the renamed service test and the Write an issue route test pass in the final run.
- [x] 2.3 Add `folder` (the folder the session was started in, from the project-folder helper used in `repositories/db/queries.py`) and `folder_exists` to the transcript items and to the Timeline cards in `schemas/` and the services that build them. Verify: new tests for a plain folder, a deleted folder, a session that `cd`s into a subfolder and a worktree session.
- [x] 2.4 Docs task: modified wiki/contributing/backend/API-Routes.md and wiki/contributing/backend/Data-Layer.md for `/api/repo-targets`, removed focus route and the new folder fields. Verify: `python scripts/check_docs.py` passes.

## 3. Frontend: remove Terminals, pairing and the actions that start a terminal

Satisfies: web-dashboard (The app has no Terminals section), remote-session-control (auto-approve PC-only), dashboard-settings (removed).

- [x] 3.1 Delete `web/src/components/terminals/`, `pages/Terminals*`, `pages/TerminalView*`, `pages/DevicesPage*`, `api/terminalSocket*`, `api/deviceAuth*`, `api/deviceStorage.ts`, `hooks/useTerminalAccess.ts`, `hooks/useTerminalSession*`, `hooks/useSessionChanges*`, `hooks/useSessionHistory*`, `lib/terminalRows*`, `lib/conversation*`, `components/sessions/ResumeDialog*`. Verify: `git ls-files web/src | grep -i "terminal\|device"` lists nothing but files edited in 3.2 to 3.5.
- [x] 3.2 Edit `App.tsx` (remove terminal routes; `/terminals/*` redirects to Live), `Nav.tsx`, `AppShell.tsx` (no in-session layout), `icons.tsx` (unused terminal icons), `vite.config.ts` comment, and their tests. Verify: `npm run build` in `web/` type-checks in the final run.
- [x] 3.3 Edit `queries.ts`, `types.ts` and `queries.test.tsx`: remove terminal, device, ticket, changes, history, focus, resume and start-session hooks and types; add `useRepoTargets`. Edit `lib/startTargets.ts` into `lib/repoTargets.ts`. Verify: no remaining reference to a removed export (`tsc` in the final run).
- [x] 3.4 Edit `LiveControl.tsx` (remove Open terminal, Resume, session limit), `AllList.tsx` (remove resume flow, play icon, caption, `useTerminalAccess`), `AutoApproveControl.tsx` (switch only when local, read-only text otherwise, no device name), `TimelineView.tsx` and `TimelineCard.tsx` (remove Open in terminal and Resume from handover), `FlagIssueDialog.tsx` and `IssuesView.tsx` (remove Start a session, worktree choice; keep Copy prompt and Write an issue; use `useRepoTargets`), `SettingsPage.tsx` (remove the Terminals card and `#terminals` scroll), and their tests. Keep every other behavior of those files. Verify: updated component tests assert the removed controls are absent and AutoApproveControl is read-only on a non-local device.
- [x] 3.5 Docs task: removed wiki/contributing/frontend/Terminals-Page.md and wiki/user-guide/navigating-the-ledger/Terminals.md; modified wiki/contributing/frontend/Api-Layer.md, wiki/contributing/frontend/Shared-Components.md, wiki/contributing/frontend/Shell-And-Theme.md, wiki/user-guide/navigating-the-ledger/Live-Sessions.md, wiki/user-guide/navigating-the-ledger/Settings.md, wiki/user-guide/navigating-the-ledger/Remote-Access.md; remove links in wiki/_Sidebar.md and wiki/Home.md, and the Terminals row in the CLAUDE.md routing table. Verify: `python scripts/check_docs.py` passes.

## 4. Copy resume command

Satisfies: web-dashboard (Copy resume command on session cards and rows; feedback has no toast; disabled when the folder is gone).

- [x] 4.1 Add a shared `CopyResumeCommand` component and hook in `web/src/components/sessions/`: builds the two lines from `folder` and `session_id`, writes them with `navigator.clipboard.writeText`, shows "Copied" with a check icon for about two seconds, an inline `role="status"` line "Resume command copied. Paste it in a terminal." that keeps its space, and the disabled state with "Folder no longer exists". Build from `TimelineCard.dc.html` frames B to G and `FlowBrowse.dc.html` step 5. Verify: component tests cover copy text, Copied state revert, disabled state and no toast.
- [x] 4.2 Place it: first button on `TimelineCard.tsx`, last cell of the All sessions Actions column in `AllList.tsx`, and under the header of `SessionDialog.tsx` with the exact command shown below. Hidden when status is Working or Working in background; shown otherwise, on the PC and on remote devices. Verify: Timeline, AllList and SessionDialog tests for each status and for a folder-gone row.
- [x] 4.3 Docs task: modified wiki/contributing/frontend/Sessions-Page.md (Open in terminal, Resume, Auto-approve text replaced; Copy resume command added) and wiki/user-guide/navigating-the-ledger/All-Sessions.md. Verify: `python scripts/check_docs.py` passes.

## 5. Scripts, gateway, hooks and widget

Satisfies: network-access (gateway), session-lineage (hook), installer, stable-instance, release-package.

- [x] 5.1 Remove the `location /api/terminals` block and its comments from `gateway/nginx.conf.template` and update `api/tests/test_gateway_template.py`. Verify: the template test passes in the final run.
- [x] 5.2 In `scripts/Ledger-Common.ps1` and `Stop-Ledger.ps1`, keep `Stop-TerminalHost` as a function labelled "legacy: stops a terminal host left by an older version" and reword the Stop help; in `Ledger-Common.ps1` reword the hook descriptions that name the Open in terminal button; in `Install-Ledger.ps1` drop the `session-terminals.jsonl` lineage file and keep the import skip entries. Verify: `api/tests/test_ledger_common.py` and `test_install_release.py` pass in the final run.
- [x] 5.3 In `hooks/ledgerScripts/Register-SessionLineage.ps1`, `hooks/Install-ClaudeHooks.ps1` and `hooks/Uninstall-ClaudeHooks.ps1`, remove the `-TerminalsFile` terminal-link recording; keep parent-link recording. Update `test_lineage_hook.py` and `test_hook_install.py`. Verify: those tests pass in the final run.
- [x] 5.4 Confirm `widget/` needs no change (`grep -ri "terminal\|pairing" widget/src` finds only `device-width`) and that `open-repo` still works. Verify: grep output shows no match; `cd widget; npm test` is part of group 8.
- [x] 5.5 Docs task: modified wiki/contributing/Setup-And-Run.md, wiki/contributing/Install-And-Release.md, wiki/contributing/Testing.md, wiki/contributing/services/Gateway.md, wiki/contributing/services/Hooks.md, wiki/contributing/services/Widget.md, wiki/user-guide/additional-services/MCP-Server.md, wiki/user-guide/additional-services/Widget.md, wiki/Glossary.md, and the README and CLAUDE.md project blurb. Verify: `python scripts/check_docs.py` passes.

## 6. Specs

- [x] 6.1 Run `openspec validate remove-terminals-and-pairing --strict` and fix any delta error. Verify: the command exits 0.
- [x] 6.2 Re-read each MODIFIED requirement against the main spec to confirm its header matches and nothing but the intended text changed. Verify: `openspec show remove-terminals-and-pairing --json --deltas-only` lists the expected requirements per capability.

## 7. Final checks

Run these tasks only after groups 1 to 6 are done.

- [x] 7.1 Hand to the test-runner agent with every file this change touched: `cd api; pytest` (default temp folder, one run), `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`, `cd widget; npm test; npm run build`, `python scripts/check_docs.py`. Verify: every command exits 0.
- [x] 7.2 Final sweep: `git grep -nEi "terminal_host|terminal_service|device_pairing|device_store|x-ledger-device|pairing" -- api web hooks gateway scripts '*.ps1'` finds only the legacy Stop-TerminalHost function and prose that means the user's own console. Verify: output reviewed and each hit named.
- [x] 7.3 Dispatch the `ui-reviewer` agent against `.scratch/terminal-removal-message-flag-design/` boards Sitemap, States, FlowRemote, SessionDetail (copy command only), FlowBrowse and TimelineCard, on the running app at 1440 px. Verify: each artboard and state has a verdict; every deviation is fixed or recorded in the change.

## Workflow follow-up

- Archive the change after review. Delete `.scratch/terminal-removal-message-flag-design/` only after all issue 165 changes are merged.
