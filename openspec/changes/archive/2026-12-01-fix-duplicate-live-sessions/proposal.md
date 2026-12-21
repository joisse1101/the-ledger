# Proposal

## Why

Since the browser terminal can continue or resume a session, one Claude Code session can run in two processes at once: one in the user's own terminal, one in a portal terminal. Claude Code writes one registry file per process, so `/api/live` lists that session twice. The web list keys its rows by session id, so every re-sort (for example after answering a prompt) leaves more copies of the row on screen. Seen on 2026-12-01: one session id with two live `claude.exe` processes, one under the terminal host.

## What Changes

- The backend lists each live session once, even when several processes run it. The merged entry keeps the most recently updated process's data and carries every process id.
- A Live item is linked to a portal terminal when any of its processes belongs to that terminal, so a merged session keeps its "Open terminal" button.
- The Live list's Process ID column shows every process id of a session, so a session run twice is visible as such.
- The web client drops repeated session ids from the Live response before rendering, so a duplicate can never pile up rows again.
- Starting in Continue mode in a folder where a live session already runs asks for confirmation first, with the same warning as Resume. Today Continue opens the folder's latest session without any check.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `web-dashboard`: the Live list shows each session once and lists all of its process ids.
- `browser-terminal`: a session run by two processes stays linked to its portal terminal; Continue in a folder with a running session needs confirmation.

## Impact

- Backend: `api/app/domain/live_snapshot.py` (merge by session id), `api/app/domain/terminal_link.py` (match any process id), the terminal targets route and its JSON shape (`api/app/schemas/terminals.py`, `api/app/routers/terminals.py`, `api/app/services/terminal_service.py`).
- API: `/api/live` items gain `pids` (list of numbers); `pid` stays. `/api/terminals/targets` items gain `has_live_session` (boolean). Both are additions; no field is removed.
- Frontend: `web/src/api/queries.ts` (`useLive`), `web/src/api/types.ts`, `web/src/components/sessions/LiveList.tsx`, `web/src/pages/TerminalsPage.tsx`.
- Docs: `wiki/contributing/backend/API-Routes.md`, `wiki/contributing/backend/Live-Sessions-And-Prompts.md`, `wiki/contributing/frontend/Sessions-Page.md`, `wiki/contributing/frontend/Terminals-Page.md`, `wiki/User-Guide/Terminals.md`.
