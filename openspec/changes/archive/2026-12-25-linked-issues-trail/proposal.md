# Proposal: linked-issues-trail

Depends on: linked-issues-flag-dialog

## Why

The trail is where the user looks at one follow-up in full, so it is where linked issues are managed and checked (GitHub issue #183). This is change 5 of 7.

## What Changes

- The trail of every follow-up, handovers included, gets a "Linked issues" section with each issue's host, repo, number, title, status and why a check failed.
- Link an issue adds one or more; Remove takes a link off and offers Undo.
- Check status checks them all. While it runs the last statuses stay. Without a network the trail says so and offers Try again.
- When every issue was checked and is closed, and the follow-up is not Done, the section offers Mark done and Not now. Nothing is marked done by itself.
- Another device sees the links and the last known statuses, and no action.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `follow-ups-view`: the Linked issues section of the trail and its actions.

## Impact

- Frontend: `FollowUpTrail.tsx`, `FollowUpRow.tsx` (the action bar), `useFollowUpActions.tsx`, a new `LinkedIssues.tsx` and `useIssueCheck.ts`, `web/src/lib/linkedIssues.ts`, `web/src/api/queries.ts`.
- No backend change.

Wiki pages:
- modified wiki/contributing/frontend/Follow-Ups-Page.md
- modified wiki/contributing/frontend/Api-Layer.md
- modified wiki/user-guide/navigating-the-ledger/Follow-Ups.md
