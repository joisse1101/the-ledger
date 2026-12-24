# Proposal: follow-ups-data-model

Depends on: none

## Why

Handed-over sessions pile up, because a handover stays open until the user resolves its issue, and bookmarks are kept on a card where they are easy to lose (GitHub issue #173). One stored model for everything flagged to come back to is the base for the Follow-ups tab. This is change 1 of 8.

## What Changes

- **BREAKING (stored data):** the history store moves from issues, bookmarks and evidence to follow-ups with three kinds (Fix later, Bookmark, Handover) and three statuses (Waiting, Picked up, Done). The upgrade runs once, in one transaction, after a backup copy of the file is made. No row is lost.
- An old issue with several flags stays one follow-up that lists all of them. New flags always make one follow-up each.
- Follow-ups keep the numbers of the issues they come from, shown as `FU-<n>`, so prompts that were already copied still work.
- A handover becomes Done when its session gets new messages, when a session starts with its prompt, or when the user links a session. Fix later becomes Picked up. A bookmark stays Waiting.
- Undo and Reopen hold: the Ledger does not find an undone pickup again.
- A session is Handed over only while its handover follow-up is Waiting.
- **BREAKING (local API):** `/api/issues*` becomes `/api/follow-ups*`, and tagging a flag to an existing issue, raising an issue from a flag, removing a flag and the note type Issue go away. The page is the only client and changes in the same change.
- The Issues tab keeps its layout and shows the new words until `follow-ups-list-and-trail` replaces it.

## Capabilities

### New Capabilities
- `follow-ups`: what a follow-up is, its kinds, statuses, number and events, how a pickup is found, linking, undo and reopen, and the upgrade of older data.

### Modified Capabilities
- `handover-issue`: a handover makes a follow-up; the rules about one issue across handovers and resolving by hand go.
- `handover-writer`: the handover carries its follow-up.
- `session-flags`: a flag makes a follow-up; tagging, evidence and flag removal go.
- `session-log`: issue storage is replaced by follow-ups; local-only writes name the new actions.
- `session-notes`: the note type Issue goes.
- `session-status`: Handed over shows only while the follow-up is Waiting.
- `mcp-server`: `get_issue_trace` returns the new statuses.
- `web-dashboard`: the Issues view, flags and note form use the new words and drop the issue picker.

## Impact

- Backend: `api/app/repositories/db/connection.py`, `session_log_store.py`, `message_flag_store.py`, `checkpoint_flag_store.py`, `note_store.py`; `api/app/domain/issue_trace.py`, `timeline.py`, `live_snapshot.py`; `api/app/services/issue_trace_service.py`, `session_log_service.py`, `message_flag_service.py`, `checkpoint_flag_service.py`, `note_service.py`, `issue_service.py`, `handover_files.py`; the matching routers, schemas and MCP tool.
- Frontend: `web/src/api/`, `web/src/lib/issues.ts` and the components that read issues.
- Data: `history.db` is rewritten once. An older app version cannot read the new tables; the backup copy is the way back.

Wiki pages:
- modified wiki/contributing/backend/History-Store.md
- modified wiki/contributing/backend/API-Routes.md
- modified wiki/contributing/backend/Live-Sessions-And-Prompts.md
- modified wiki/contributing/backend/MCP-Server.md
- modified wiki/contributing/backend/Security.md
- modified wiki/contributing/frontend/Sessions-Page.md
- modified wiki/user-guide/navigating-the-ledger/All-Sessions.md
- modified wiki/Glossary.md
