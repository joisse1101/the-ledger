# Design

## Context

See proposal.md for why. The flag and Continue dialogs exist. The session components still show rows of buttons and their own issue lines (`HandoverIssueLine.tsx`). The payloads of the list, Timeline, session card and report each carry `handover_issue` in their own way.

Design files: `Sessions.dc.html`, `SessionDetail.dc.html`, `SessionsTimeline.dc.html`, `SessionsReport.dc.html`, `TimelineCard.dc.html`, `TimelineStates.dc.html`, `CheckpointFlag.dc.html`, `AddNote.dc.html`, `SessionStatuses.dc.html`, `States.dc.html`, `Main.dc.html`, and the workflow pages `FlowBrowse`, `FlowTimeline`, `FlowMessageFlag` and `FlowClaudeOnRequest`.

## Goals / Non-Goals

**Goals:** the same words and actions for one session wherever it shows.

**Non-Goals:** the note form beyond its wording, the Live page's own controls, `LivePhone.dc.html` and frame 3 of `States.dc.html` (change 7), and every `/handover` line (change 8). The widget draws the same status set and needs no change.

## Decisions

### D1. One field for the links
Each session payload carries `follow_up: {waiting, continued_in, continues}`, built by one function in the follow-up service from the events, for a list of session ids at once. `waiting` is the number and title of the Waiting handover. The other two name a session and the follow-up. The page draws them with one `FollowUpLine` component. Alternative: the page works it out from the follow-up list. Rejected, because each page would need the whole list.

### D2. One menu component
`ActionsMenu` follows the menu button pattern: `aria-haspopup="menu"`, `role="menu"`, arrow keys, Escape and focus return. Which items a session gets, with their reasons, is a pure function in `web/src/lib/sessionActions.ts`, used by the list and the Timeline. An off item uses `aria-disabled` and stays focusable, so its reason can be read with the keyboard.

A dialog opened from a menu gives focus back to the "…" button, because the menu item no longer exists then.

### D3. Copy keeps the menu open
Copy resume command shows Copied inside the menu. Closing the menu would hide the only confirmation, since there is no toast.

### D4. The reasons come from the server
The page shows the reasons the API already sends for Claude actions (`claude` on a card), and does not word them itself.

### D5. Try again keeps what the user typed
The state of a handover run already lives in the running backend. It also keeps the request's note and point, and `GET /api/sessions/{id}/handover/run` returns them. The card's Try again opens the flag dialog with them. Alternative: columns in `handover_failures`. Rejected, because a table change is not worth a note that only matters until the next try.

### D6. A failed summary does not hide the last good one
A Timeline card carries `last_summary` (the newest summary that worked) beside `latest_checkpoint` (the newest attempt). The card shows the first and warns about the second.

### D7. Differences from the design that stay
- See the trail stands beside "Waiting in Follow-ups", and "Continues" is itself the link to the trail, so one link does not appear twice.
- The estimate of a Claude action is a dialog, not a box on the card, as on every other surface.
- The Live list says "Needs you" and shows what the session waits for in its own column. The other surfaces show the label "Needs decision: <tool>" of session-status.
- The range button says "Months". The empty lists use the wording of the report's design file.
- The copied report has no "Waiting in Follow-ups" lines, which the design only marks as proposed.
- The failed refresh of All sessions shows in the header only, as before this change.

## Risks / Trade-offs

- [Many design files in one change] → tasks go surface by surface, and the review runs in two passes.
- [A narrow window clips a menu at the edge] → it opens to the side with room and scrolls inside itself.
