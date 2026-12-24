# Proposal: follow-ups-clear-old-handovers

Depends on: follow-ups-link-and-suggest

## Why

Handovers that were finished long ago still wait, and closing them one by one is slow (GitHub issue #173). This is change 6 of 8.

## What Changes

- A banner on the Follow-ups list counts the handovers that have waited more than 7 days.
- It opens a checklist. Handovers with a likely continuation are ticked at first, and the user can open that session or say it is not the same work.
- Mark done closes only the ticked handovers and links each to its likely session. One Undo puts exactly those back.
- No session and no note is deleted.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `follow-ups`: marking several follow-ups done in one action, with one undo.
- `follow-ups-view`: the banner, the checklist and its result.

## Impact

- Backend: one new route under `/api/follow-ups` and its service function.
- Frontend: new `OldHandoversBanner.tsx` and `ClearHandoversDialog.tsx`.

Wiki pages:
- modified wiki/user-guide/navigating-the-ledger/Follow-Ups.md
- modified wiki/contributing/frontend/Follow-Ups-Page.md
- modified wiki/contributing/frontend/Shared-Components.md
- modified wiki/contributing/backend/API-Routes.md
