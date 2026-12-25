# Proposal: linked-issues-store

Depends on: none

## Why

A follow-up holds one `issue_url`, so work that led to several issues cannot be tracked from it (GitHub issue #183). This is change 1 of 7: it gives linked issues their own storage, which the later changes build on.

## What Changes

- A follow-up holds any number of linked issues, each with its host, repo, number, last known status, title and check time.
- Opening an older history store moves every `issue_url` into the new table once, after saving a copy of the store. No link is lost.
- "Also create a GitHub issue" adds the created issue to that list. A follow-up that already has a link no longer refuses another issue.
- **BREAKING** The follow-up, message-flag and checkpoint-flag routes and the MCP tool `get_follow_up_trace` return a list `issues`. The field `issue_url` is removed.
- The page reads the list: the trail shows one link per linked issue. The look stays as it is until later changes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `follow-ups`: a follow-up keeps a list of linked issues instead of one link; older links are moved.
- `session-flags`: a created GitHub issue joins the list, and a second issue is allowed.
- `mcp-server`: `get_follow_up_trace` returns the linked issues.

## Impact

- Storage: `api/app/repositories/db/connection.py`, `follow_up_upgrade.py`, a new `linked_issue_upgrade.py`, a new `api/app/repositories/linked_issue_store.py`, `session_log_store.py`, `note_store.py`.
- Rules: a new `api/app/domain/linked_issue.py`, `follow_up_service.py`, `issue_service.py`, `message_flag_service.py`, `checkpoint_flag_service.py`, `continue_service.py`, `handover_files.py`.
- Frontend: `web/src/api/types.ts`, `FlagDialog.tsx`, `FollowUpTrail.tsx` and the tests that build a follow-up.
- MCP clients that read `issue_url` must read `issues`.
- An older version of the Ledger cannot use the upgraded store; the saved copy is the way back.

Wiki pages:
- modified wiki/contributing/backend/History-Store.md
- modified wiki/contributing/backend/API-Routes.md
- modified wiki/contributing/backend/MCP-Server.md
- modified wiki/contributing/backend/Logging.md
- modified wiki/user-guide/additional-services/MCP-Server.md
