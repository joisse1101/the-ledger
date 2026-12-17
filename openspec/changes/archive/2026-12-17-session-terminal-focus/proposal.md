## Why

Issue #147 wants an Open in terminal button on Timeline cards, so a person coming back to the PC can jump from a card to the terminal its session runs in. Claude Code has no API for that and the Ledger ships no VS Code extension. This change is the fifth of nine. It finds the owning VS Code window through the process tree and brings it to the front.

## What Changes

- The existing SessionStart lineage hook also records, for each session, the chain of parent processes it runs under (name, id, start time) and the VS Code environment hints. It writes one JSON line to `session-terminals.jsonl` in the history folder.
- New `POST /api/sessions/{id}/focus-terminal`: local requests only (403 for a remote device), CSRF header as for every non-GET. It reads the recorded chain, finds the VS Code process that owns the window, checks the process is still the one recorded, and runs `Focus-VSCodeWindow.ps1` to bring that window to the front.
- When no link was recorded, the process is gone, or no window matches, the endpoint answers 409 with a reason and the Timeline card opens the existing Resume dialog ("Resume in a new terminal" flow) instead.
- The Timeline card of a live session gets an Open in terminal button. It is not drawn for remote devices.
- Installer: `Install-ClaudeHooks.ps1` and `Install-Ledger.ps1` bake in the terminals file path next to the links file.
- Deviation from the issue's "focuses the terminal": the VS Code window comes to the front, not the single terminal tab inside it.

## Capabilities

### New Capabilities
None.

### Modified Capabilities
- `session-lineage`: the hook records the terminal link.
- `network-access`: the focus route is local-only.
- `web-dashboard`: the Open in terminal button and its fallback.

## Impact

- Hooks: `hooks/ledgerScripts/Register-SessionLineage.ps1`, new `hooks/ledgerScripts/Focus-VSCodeWindow.ps1`, `Install-ClaudeHooks.ps1`, `Install-Ledger.ps1`.
- API: `paths.py`, new `repositories/session_terminals.py`, `infra/window_focus.py`, `services/terminal_focus_service.py`, `routers/sessions.py`.
- Web: `api/queries.ts`, `TimelineCard.tsx`, `TimelineView.tsx`, `sessions.css`.
- Docs: wiki Hooks, Security, API-Routes, Logging, Sessions-Page.
