# Design

## Context

See proposal.md for why. Each user action already has an `action_id` that its events share, and suggestions come with each Waiting handover. The design file is `followups-cleanup-default-desktop.dc.html`, plus the banner in `SessionsIssues.dc.html`.

## Goals / Non-Goals

**Goals:** close many handovers with one decision the user can check and take back.

**Non-Goals:** closing anything by age alone or by a timer, a setting for the 7 days, a checklist for Fix later or Bookmark.

## Decisions

### D1. One route, one transaction, one action
`POST /api/follow-ups/done` takes `[{id, link_session_id?}]` and writes every event with one `action_id` in one transaction. `POST /api/follow-ups/undo` takes that `action_id` and undoes it on each follow-up where nothing came after it. The undo of a single follow-up uses the same function. Alternative: the page calls the single route for each. Rejected, because a failure halfway would leave a set that no Undo describes.

### D2. Age counts from the newest handover note
A handover that was handed over again last week is not old, although its number is. "More than 7 days" is counted in hours from that time (over 168), with one constant next to the rule. The server sends `waiting_since`; the page compares it, so the banner and the checklist agree.

### D3. The match shown is the match sent
The page sends the session it showed. A suggestion that changed meanwhile gives 409 with the handovers it concerns, and the checklist loads again. "Not the same work" is the same answer as `No, keep waiting` and is saved at once, so it holds on the list too.

### D4. Rows run from the newest to the oldest, and the order stays
The design's rows rise in age, so the checklist sorts by age. The result and the list after Undo keep the order of the checklist. A result names at most three titles, then a count.

### D5. Differences from the design that stay
- Open session opens a new tab, so that the ticks are not lost.
- The texts for a conflict, a failed save and an empty checklist are the app's own. The design has none.
- More than 500 handovers in one action are refused by the server. The page does not split them.

## Risks / Trade-offs

- [A wrong suggestion is ticked at first] → the row names the session and opens it, and one Undo restores all. This is what the issue asks for.
- [Many old handovers after the upgrade] → the list scrolls inside the dialog and Select all is at its top.
