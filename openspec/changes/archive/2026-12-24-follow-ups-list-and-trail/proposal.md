# Proposal: follow-ups-list-and-trail

Depends on: follow-ups-data-model

## Why

The user needs one place that shows everything flagged to come back to and where each piece of work went (GitHub issue #173). This is change 2 of 8.

## What Changes

- The Issues tab becomes **Follow-ups**, with the number that are Waiting. An old link to the Issues view opens Follow-ups.
- The list has a Status row (Waiting, Picked up, Done) and a Kind row (All, Fix later, Bookmark, Handover). Each row says where it was flagged, how long ago, and where it was continued.
- A row offers Continue, `I continued this in…`, Mark done, Reopen and Undo link, as its status allows. Every button has a tooltip that says what the click does.
- The trail page shows the steps of one follow-up (flagged, continued, done), who did each, and the handover note.
- An empty list explains how to make a follow-up. A failed save or load says so in words.
- The MCP tool `get_issue_trace` is renamed `get_follow_up_trace`.
- The issue list, status legend, evidence list and "For tools" panel are removed.

Continue copies the existing prompt and `I continued this in…` opens the existing live-session dialog, until later changes replace both.

## Capabilities

### New Capabilities
- `follow-ups-view`: the Follow-ups list, its rows and actions, the trail, and the empty and failure states.

### Modified Capabilities
- `follow-ups`: Undo also takes back Reopen, and an undone link can be put back.
- `web-dashboard`: the third view is Follow-ups; the Issues view requirements go.
- `mcp-server`: the trace tool is renamed.

## Impact

- Frontend: new `FollowUpsView.tsx`, `FollowUpRow.tsx`, `FollowUpTrail.tsx` in `web/src/components/sessions/`; `web/src/lib/issues.ts` becomes `followUps.ts`; `SessionsHeader.tsx`, `SessionsPage.tsx`, `sessionFilters.ts`. `IssuesView.tsx`, `IssueEvidenceList.tsx`, `IssueStatusBadge.tsx`, `IssueStatusChips.tsx` and `HandoverIssueParts.tsx` are removed.
- Backend: `api/app/mcp/tools.py`, and the undo and restore routes in `follow_ups.py`, `follow_up_service.py` and `session_log_store.py`.
- MCP clients that call `get_issue_trace` must use the new name.

Wiki pages:
- added wiki/user-guide/navigating-the-ledger/Follow-Ups.md
- added wiki/contributing/frontend/Follow-Ups-Page.md
- modified wiki/_Sidebar.md
- modified wiki/Home.md
- modified CLAUDE.md
- modified wiki/contributing/frontend/Sessions-Page.md
- modified wiki/contributing/backend/MCP-Server.md
- modified wiki/contributing/backend/API-Routes.md
- modified wiki/contributing/backend/History-Store.md
- modified wiki/contributing/backend/Security.md
- modified wiki/user-guide/additional-services/MCP-Server.md
- modified wiki/user-guide/navigating-the-ledger/All-Sessions.md
