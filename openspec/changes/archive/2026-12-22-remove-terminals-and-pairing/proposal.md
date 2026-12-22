# Proposal

## Why

The Terminals section is broken and unused, and device pairing exists only to let a device control terminals (GitHub issue 165, sections 1 and 2). Both carry a large footprint (about 150 files) and tie into features that stay: auto-approve, the flag dialog, the Issues view and the Timeline. Removing them first, before the other issue 165 changes, leaves one smaller codebase for those changes to build on.

## What Changes

- **BREAKING** Delete the Terminals pages, list, start flow, conversation view and the session host process, with their routes, WebSocket, settings (the session limit) and the Settings Terminals card.
- **BREAKING** Delete device pairing: pairing routes, device store, device proofs and the device header. The sign-in QR code and Remote mode stay.
- **BREAKING** Auto-approve can be switched only on the PC. Other devices read its state; no device name is shown.
- **BREAKING** Remove the actions that start a terminal: Timeline "Open in terminal" and "Resume from handover", Issues and flag dialog "Start a session", the Resume dialog and play icon in All sessions, and "Open terminal" on Live. Delete the focus-terminal action and the lineage hook's terminal-link recording.
- Add Copy resume command on Timeline cards, All sessions rows and the session card: two lines (`cd "<folder>"`, `claude --resume <session id>`), hidden on Working and Working in background, disabled with "Folder no longer exists", with a "Copied" button and inline status line, no toast. The API gains a started-in folder and a folder-exists flag for each session it lists.
- Rename the surviving repo list (used by Write an issue) from terminal start targets to repo targets: `repo_target_service` and `GET /api/repo-targets`; drop worktree creation.
- Remove `claude-agent-sdk` (and `websockets` if nothing else imports it) from the requirements, the terminal block of the gateway template, and the terminal host stop code in the start and stop scripts (kept as a one-release legacy cleanup in `Stop-Ledger.ps1`).
- Remove the `browser-terminal` and `device-pairing` specs and the Terminals wiki pages; update the other specs and pages that mention them.

Not in scope: Copy resume prompt, handover issue, flagging a message, Claude on request, statuses (sibling changes). The unused `portal_starts` table in the session log database is left in place.

## Capabilities

### New Capabilities

None. Copy resume command is added to the existing `web-dashboard` capability.

### Modified Capabilities

- `browser-terminal`: every requirement removed (the capability is deleted at archive).
- `device-pairing`: every requirement removed (the capability is deleted at archive).
- `remote-session-control`: auto-approve is PC-only with no device owner; portal prompt requirements removed.
- `network-access`: terminal sockets, tickets, device proof and the terminal gateway route removed; focus-terminal requirement removed.
- `web-dashboard`: Open in terminal removed; Resume from handover removed from the Timeline; Copy resume command added; no Terminals section.
- `dashboard-settings`: session limit and Terminals section requirements removed.
- `session-lineage`: terminal-link and terminal-session requirements removed.
- `handover-writer`: Resume from handover route removed.
- `release-package`: requirements no longer cover the session host.
- `installer`, `stable-instance`: no paired devices or terminal host state in the data folder.
- `mcp-server`: references to terminals and pairing removed.

`session-status` also names the Terminals list; the statuses sibling change rewrites that requirement, so it is left to that change to avoid a conflicting delta.

## Impact

- API: delete `app/terminal_host/`, terminal and device routers, services, domain, repositories and schemas; edit `main.py`, `deps.py`, `core/security.py`, `routers/live.py`, auto-approve, prompt and decision services, `pending_decisions`, `session_memory`, session log and issue services, the settings stack; add folder fields to the transcript and Timeline payloads.
- Web: delete `components/terminals/`, Terminals and Devices pages, socket and device auth modules and their hooks; edit nav, routes, `queries.ts`, `types.ts`, Live control, All sessions, Timeline, session card, flag dialog, Issues view, Settings page.
- Scripts, gateway, hooks: `Stop-Ledger.ps1`, `Ledger-Common.ps1`, `Install-Ledger.ps1`, the nginx template, the lineage hook and its installer.
- Dependencies: `claude-agent-sdk` removed.
- Data left on disk and ignored: `terminal-host.json`, device files, `session-terminals.jsonl`, the old settings key.

Wiki pages:
- removed wiki/contributing/frontend/Terminals-Page.md
- removed wiki/user-guide/navigating-the-ledger/Terminals.md
- modified wiki/contributing/backend/API-Routes.md
- modified wiki/contributing/backend/Logging.md
- modified wiki/contributing/backend/Live-Sessions-And-Prompts.md
- modified wiki/contributing/backend/Security.md
- modified wiki/contributing/backend/Data-Layer.md
- modified wiki/contributing/backend/MCP-Server.md
- modified wiki/contributing/Setup-And-Run.md
- modified wiki/contributing/Install-And-Release.md
- modified wiki/contributing/Testing.md
- modified wiki/contributing/frontend/Sessions-Page.md
- modified wiki/contributing/frontend/Api-Layer.md
- modified wiki/contributing/frontend/Shared-Components.md
- modified wiki/contributing/frontend/Shell-And-Theme.md
- modified wiki/contributing/services/Gateway.md
- modified wiki/contributing/services/Hooks.md
- modified wiki/contributing/services/Widget.md
- modified wiki/user-guide/navigating-the-ledger/All-Sessions.md
- modified wiki/user-guide/navigating-the-ledger/Live-Sessions.md
- modified wiki/user-guide/navigating-the-ledger/Remote-Access.md
- modified wiki/user-guide/navigating-the-ledger/Settings.md
- modified wiki/user-guide/additional-services/MCP-Server.md
- modified wiki/user-guide/additional-services/Widget.md
- modified wiki/Glossary.md
- modified wiki/Home.md
- modified wiki/_Sidebar.md
- modified CLAUDE.md (routing table row for Terminals pages and device pairing)
