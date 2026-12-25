# Proposal: linked-issues-list

Depends on: linked-issues-trail

## Why

The user should see from the list which follow-ups are finished on GitHub or GitLab, without opening each trail (GitHub issue #183). This is change 6 of 7.

## What Changes

- A row with linked issues shows how many are open, closed and could not be checked, and when they were checked, or that they were not checked yet.
- Check status on the row checks the issues of that one follow-up. There is no "check all".
- A row says when some issues could not be checked and links to the trail for the reason, and says when there was no network, with Try again.
- When every issue is closed the row offers Mark done and Not now, as the trail does.
- Another device sees the line and no button.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `follow-ups-view`: the linked-issue line of a list row and its actions.

## Impact

- Frontend: `FollowUpRow.tsx`, `FollowUpsView.tsx`, a new `IssueLine.tsx` in `web/src/components/sessions/`, `web/src/lib/linkedIssues.ts`.
- No backend change.

Wiki pages:
- modified wiki/contributing/frontend/Follow-Ups-Page.md
- modified wiki/user-guide/navigating-the-ledger/Follow-Ups.md
