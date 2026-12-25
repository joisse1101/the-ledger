# Proposal: remove-handover-command

Depends on: none

## Why

The `/handover` command is a Claude Code skill, and the toolkit now ships it as `/jois-session-handover` (GitHub issue #182). Keeping a second copy in the Ledger means two skills that do the same thing, and an installer option, a page step and a backend flag that exist only for the copy.

## What Changes

- **BREAKING:** the `/handover` skill and its installer option are removed. `Install-Ledger.ps1` no longer takes `-HandoverCommand`, and the hook scripts no longer take `-IncludeHandoverCommand`. The checklist has seven extras.
- **BREAKING:** `GET /api/meta` no longer returns `handover_command_installed`.
- The flag dialog no longer copies or explains the command, and the empty Follow-ups list no longer names it.
- Hand over is off while a session is Working or Working in background, with the reason as text, in the flag dialog and in the session's actions. The command was the only way to hand over during a turn. Try again after a failed handover is off for the same time.
- A session in Your turn goes straight to the token estimate.

These stay: the `save_handover` MCP tool that the toolkit's skill calls, the rule that a handover saved during a turn does not close itself, and the Ledger's own Hand over, where a separate Claude run writes the note.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `handover-command`: every requirement removed (the capability is deleted at archive).
- `installer`: the requirement for the command as an extra is removed.
- `follow-ups-view`: Hand over is off during a turn, and the requirements for offering, copying and naming the command are removed.
- `web-dashboard`: Hand over on a session's actions is off during a turn.

## Impact

- Skill and scripts: `hooks/ledgerSkills/`, `hooks/Install-ClaudeHooks.ps1`, `hooks/Uninstall-ClaudeHooks.ps1`, `hooks/README.md`, `Install-Ledger.ps1`, `scripts/Ledger-Common.ps1`.
- Backend: `api/app/services/handover_service.py`, `api/app/routers/meta.py`.
- Frontend: the flag dialog, the session actions, the Follow-ups empty list and the `Meta` type.
- Users: `/handover` shipped in `v1.5.0-alpha`. An installed copy keeps working, because `save_handover` stays, until its `handover` skill folder is deleted by hand. An unattended install that still passes `-HandoverCommand` fails with an unknown-parameter error.

GitHub generates the release notes from pull request titles, so the text below goes into the pull request's description, and by hand into the release after it is tagged:

> `/handover` moved to the toolkit as `/jois-session-handover`. The `-HandoverCommand` switch of `Install-Ledger.ps1` is gone, so remove it from scripts. An installed copy of `/handover` stays until you delete the `handover` folder in your Claude Code skills folder.

Wiki pages:
- modified wiki/contributing/frontend/Follow-Ups-Page.md
- modified wiki/contributing/frontend/Sessions-Page.md
- modified wiki/contributing/backend/API-Routes.md
- modified wiki/contributing/services/Hooks.md
- modified wiki/contributing/Install-And-Release.md
- modified wiki/contributing/Setup-And-Run.md
- modified wiki/user-guide/Getting-Started.md
- modified wiki/user-guide/navigating-the-ledger/All-Sessions.md
- modified wiki/user-guide/navigating-the-ledger/Follow-Ups.md
