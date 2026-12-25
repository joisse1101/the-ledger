# Design

## Context

See proposal.md for why. `linked-issues-trail` made `useIssueCheck`, the rules in `lib/linkedIssues.ts`, and the way the action bar leaves out Mark done while the offer shows. The list's answer already carries each follow-up's issues.

The look comes from the design files of GitHub issue #183: `SessionsIssues.dc.html` at 1440 px and `followups-list-default-mobile.dc.html` at 390 x 844, for rows that are mixed, not checked, all closed, partly failed and without network, and the lists in `followups-list-readonly-desktop.dc.html` and `followups-list-readonly-mobile.dc.html` at the same two sizes. They win over this text where layout, wording, states or interactions differ, and a difference is recorded here.

## Goals / Non-Goals

**Goals:** the drawn line, with nothing about a check written twice.

**Non-Goals:** sorting or filtering by issue status, and checking several rows at once.

## Decisions

### D1. `IssueLine.tsx` under the note

It draws the line with Check status, the link to the trail, the no-network message and the offer, in the drawn order: after the note and before the continuation. It returns nothing without issues. `lib/linkedIssues.ts` gets `issueLine(issues, now)` for the words.

### D2. The state belongs to the follow-up

Each row calls `useIssueCheck` with its follow-up's number, so a check on one row leaves the others alone, and two rows can be checked at once. `linked-issues-trail` keeps this state per follow-up until the page is reloaded, so the row and the trail share it: "Not now" pressed on one also holds on the other, and a check that runs shows as busy on both.

Alternative: one state in `FollowUpsView` by follow-up number. Rejected, because nothing outside the row and the trail reads it.

### D3. The trail link

"See why on the trail" is the same link as the title. The trail then shows each issue's reason, so the row does not repeat it.

### D4. Focus

A check leaves the focus on its button. Try again and Not now go away with their message, so the focus moves to Check status. After Mark done the focus follows the list's own rule and goes to the message.

## Risks / Trade-offs

- [A list with many rows, each with a hook] → the hook holds a few values and asks for nothing by itself.
- [The list is loaded again after a check, and the rows are drawn anew] → rows are keyed by number, so the state and the focus stay.

## Differences from the design files

- Check status, Try again and Not now have tooltips, as on the trail.
- For a screen reader the buttons of the offer name the follow-up too, because several rows can show one.
- Issues that were linked after the last check are counted as "n not checked". The files have no such row.
- `IssueParts.tsx` holds what the row and the trail draw the same way: the check button, the messages of a failed check, the offer and the announcement.
