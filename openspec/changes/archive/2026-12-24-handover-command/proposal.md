# Proposal: handover-command

Depends on: follow-ups-phone-and-read-only

## Why

An open session knows its own work best, yet a handover today needs a second Claude run that reads the transcript (GitHub issue #173). This is change 8 of 8.

## What Changes

- A `/handover [note]` command for Claude Code. The session writes its own note file, then saves it to the Ledger through a new MCP tool, `save_handover`.
- When the Ledger is not running, the note file is kept and the command says how to try again.
- The handover follow-up stays Waiting while the turn that wrote it ends. Only a later message counts as a pickup.
- The flag dialog offers `Copy /handover` for a session that is open or Working.
- The installer offers the command as one more optional extra.
- **BREAKING (rule):** the MCP endpoint gains a second tool that writes. Like `log_checkpoint`, it answers only the PC the Ledger runs on and only for a session that is live.

## Capabilities

### New Capabilities
- `handover-command`: what `/handover` does, what it saves and what it says.

### Modified Capabilities
- `mcp-server`: the `save_handover` tool, and the rule that names the tools that write.
- `follow-ups`: a handover saved during a turn does not close itself.
- `follow-ups-view`: the `/handover` choice in the flag dialog and the empty list.
- `installer`: one more extra.

## Impact

- Backend: `api/app/mcp/tools.py`, `handover_service.py`, the pickup rule.
- Frontend: `FlagDialog.tsx`, the empty state.
- Install: a skill file under `hooks/`, copied to the user's Claude Code skills folder by the installer.
- The command needs the Ledger's MCP server to be connected in Claude Code. Without it, only the note file is written.

Wiki pages:
- modified wiki/contributing/services/Hooks.md
- modified wiki/contributing/backend/MCP-Server.md
- modified wiki/contributing/backend/Live-Sessions-And-Prompts.md
- modified wiki/contributing/Setup-And-Run.md
- modified wiki/user-guide/additional-services/MCP-Server.md
- modified wiki/user-guide/navigating-the-ledger/Follow-Ups.md
- modified wiki/user-guide/Getting-Started.md
- modified wiki/user-guide/navigating-the-ledger/All-Sessions.md
- modified wiki/contributing/frontend/Follow-Ups-Page.md
- modified wiki/contributing/frontend/Sessions-Page.md
- modified wiki/contributing/backend/API-Routes.md
- modified wiki/contributing/backend/History-Store.md
- modified wiki/contributing/backend/Logging.md
- modified wiki/contributing/Install-And-Release.md
