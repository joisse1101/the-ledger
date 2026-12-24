# Proposal: follow-ups-phone-and-read-only

Depends on: follow-ups-clear-old-handovers

## Why

Follow-ups should be readable from a phone, but Manage Sessions is desktop only, and another device must not change anything (GitHub issue #173). This is change 7 of 8.

## What Changes

- The Follow-ups view opens on a narrow screen, with phone layouts of the list, trail, dialogs, picker and checklist. The rest of Manage Sessions stays desktop only, and its notice links to Follow-ups.
- Live on a phone gets a Follow-ups row with the number waiting.
- On another device Follow-ups is read only: it says so at the top, actions are off with the reason, and the handover note can be read.

The server already refuses changes from another device; this change does not touch the locality rules.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `follow-ups-view`: the phone layouts and the read-only view.
- `responsive-layout`: Follow-ups is no longer desktop only.

## Impact

- Frontend: the components under `web/src/components/sessions/` for follow-ups, `SessionsPage.tsx`, the desktop-only notice, `LiveList.tsx`.
- Backend: none.

Wiki pages:
- modified wiki/user-guide/navigating-the-ledger/Follow-Ups.md
- modified wiki/user-guide/navigating-the-ledger/Live-Sessions.md
- modified wiki/user-guide/navigating-the-ledger/Remote-Access.md
- modified wiki/contributing/frontend/Follow-Ups-Page.md
- modified wiki/contributing/frontend/Shell-And-Theme.md
- modified wiki/contributing/frontend/Shared-Components.md
