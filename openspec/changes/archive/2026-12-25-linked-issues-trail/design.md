# Design

## Context

See proposal.md for why. The backend has every route this needs: add, remove and restore (`linked-issues-add-remove`) and `check-issues` (`linked-issues-status-check`). `LinkIssuesField.tsx` and `lib/linkedIssues.ts` came with `linked-issues-flag-dialog`.

- `FollowUpTrail.tsx` draws one link per issue as a stopgap from `linked-issues-store`.
- `useFollowUpActions` runs the actions of the list and the trail: requests, the message with Undo, the failure text and the focus.
- `actionsFor` decides which buttons a follow-up gets, and `FollowUpActions` has an `only` list already.

The look comes from the design files of GitHub issue #183: `HandoverIssue.dc.html` sections 9 and 9a to 9d at 1440 px, `followups-trail-default-mobile.dc.html` in the same states at 390 x 844, the trails in `followups-list-readonly-desktop.dc.html` (1440 px) and `followups-list-readonly-mobile.dc.html` (390 x 844), and `followups-issue-check-interaction.dc.html` for steps, rules and edge cases. They win over this text where layout, wording, states or interactions differ, and a difference is recorded here.

## Goals / Non-Goals

**Goals:** the section as drawn; a check and an offer the list can share in the next change.

**Non-Goals:** the list rows and the Continue prompt.

## Decisions

### D1. Parts

- `LinkedIssues.tsx` draws the section, between the note or quote and the steps, for every kind and status.
- `useIssueCheck.ts` holds, per follow-up, whether a check runs, whether the last one reached no server, whether the offer was put off, and the announcement. The trail and the row both use it.
- `lib/linkedIssues.ts` gets the pure rules: the status words, the reason words, `closedCount`, `isAllClosed` and the time line, built with the existing `ageText`.

`isAllClosed` is true when there is at least one issue and each one was checked, has no reason of a failure, and is `closed` or `not-planned`.

### D2. The words of a failure

| Reason | Words |
|---|---|
| `not-found` | No access, or the issue was not found. |
| `no-cli` | The GitHub (or GitLab) command-line tool is not installed or not signed in. |
| `unreachable` | The server could not be reached. |
| `failed` | The check did not work. Try again later. |

The first two are drawn. The other two have no drawn text, because the files show only the case where no server is reached.

### D3. Busy, no network and the offer live in the page

These three are about this page's last check, so nothing of them is stored. After a reload the last known statuses show, and the offer shows again when they allow it. The time line shows the newest check time of the issues. With an issue that was added after the check, the time stays and that issue reads Not checked.

The busy button uses `aria-disabled` and ignores clicks, as drawn, because a button that is really disabled loses the focus.

### D4. One Mark done

While the offer shows, `FollowUpActions` leaves out `done`. The offer's Mark done calls the same `onDone`, so a suggested session is linked as before, and the message with Undo is the same. The offer's buttons get tooltips like every other action, although the files draw none there, because the spec "Buttons say what they do" asks for them, and the one for Mark done must say when it also links a session.

### D5. Undo of a removal

The section keeps the last removed issue in the page and offers Undo in place. Another removal replaces it, and leaving the trail drops it, as the other Undo lines of this page do. Restore puts the issue back in its place by itself. A refused Restore shows the server's reason.

### D6. Adding

The field closes after everything was added, and stays with the refused text otherwise. Its hint is "A number is read as an issue of <repo>." With no known repo it is "Paste a full GitHub or GitLab issue link.", which the files do not draw.

### D7. Another device

The section shows only when there is an issue, as drawn, and gets no handlers there, so no button can appear. While it is not yet known whether the device may act, the section shows as on another device.

## Risks / Trade-offs

- [A check takes long] → the button stays busy and the page can be used; the server bounds each request.
- [The follow-up changes during a check] → the answer replaces the page's data, as with every action, and the server leaves removed issues alone.

## Differences from the design files

- Every button of the section has a tooltip, not only those of the offer (D4), because "Buttons say what they do" asks for it.
- The state of the last check is kept per follow-up until the page is reloaded, so it is still there after a visit to the list. Otherwise "Not now" would end when the user leaves the trail.
- "Not now" holds until the next check, also when an issue is removed. The files bring the offer back after a removal.
- After Undo the focus is on Remove of the issue that came back, not on its row.
- When the Ledger does not answer, or refuses a check, a removal or an Undo, its reason shows as a warning. The files draw none of these.
- "Linked issues" is a heading of level 3, because the title of the trail is of level 2.
- A check less than a minute ago reads "Checked just now".
- A removal is announced as "Removed GitHub alice/mock-app #12.", because a line that appears together with its text is often not read out.
