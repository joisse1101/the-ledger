# Proposal: follow-ups-session-surfaces

Depends on: follow-ups-flag-and-continue

## Why

The session list, session card, Timeline and progress report still use the old words and rows of buttons, so the same follow-up reads differently from place to place (GitHub issue #173). This is change 4 of 8.

## What Changes

- Row and card actions move into a "…" menu. Continue or `Hand over…`, Open session and Flag stay visible on a card.
- `Hand over…` is on every session. When it cannot be used, its reason is shown as text.
- A handed over session says "Waiting in Follow-ups". A session whose work went on says "Continued in X", and the other one says "Continues X".
- A flagged message or checkpoint shows its kind and status, and its filled flag opens a small panel with View in Follow-ups and Mark done.
- The progress report uses the same status words and links to the trail.
- A failed handover can be tried again from its card with the same note and point.
- Escape closes a menu, panel or dialog and returns focus to the button that opened it.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `web-dashboard`: the actions and follow-up lines on list rows, session cards, Timeline cards, messages, checkpoints and the progress report.

- `session-status`: the shared status set names the Follow-ups view.

## Impact

- Frontend: `AllList.tsx`, `SessionDialog.tsx`, `TimelineCard.tsx`, `ReportView.tsx`, `MessagesSection.tsx`, `CheckpointHistory.tsx`, a new `ActionsMenu.tsx`; `HandoverIssueLine.tsx` is removed.
- Backend: the session, Timeline and report payloads carry the session's follow-up links.

Wiki pages:
- modified wiki/user-guide/navigating-the-ledger/All-Sessions.md
- modified wiki/user-guide/navigating-the-ledger/Live-Sessions.md
- modified wiki/contributing/frontend/Sessions-Page.md
- modified wiki/contributing/frontend/Shared-Components.md
- modified wiki/contributing/frontend/Follow-Ups-Page.md
- modified wiki/contributing/backend/API-Routes.md
