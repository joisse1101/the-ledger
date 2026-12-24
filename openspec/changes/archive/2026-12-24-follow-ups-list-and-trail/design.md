# Design

## Context

See proposal.md for why. `follow-ups-data-model` gives `/api/follow-ups` with steps, flags and an `action_id` per action, and leaves the old Issues layout in place. The page keeps its state in the URL (`useSessionFilters.ts`, `SessionsPage.tsx`). Shared parts exist for buttons in a row (`ButtonSelector`), confirmation and toasts; theme tokens are described in `wiki/contributing/frontend/Shell-And-Theme.md`.

The design files are `SessionsIssues.dc.html`, `HandoverIssue.dc.html` and `followups-list-empty-desktop.dc.html`, in the zip attached to GitHub issue #173. They are the source of truth for the look. They load a small runtime and mock data; only their markup and tokens are of use.

## Goals / Non-Goals

**Goals:** the list, the trail and the empty state at desktop width, on the real data.

**Non-Goals:** the suggestion lines and "Why this match" (change 5), the old-handovers banner (change 6), phone layout and the read-only note (change 7), and the `/handover` line of the empty state (change 8). Each is drawn in these files and is left out here on purpose.

## Decisions

### D1. A view, not a page
Follow-ups stays a view of Manage Sessions: `?view=followups&status=&kind=&followup=<n>`. With `followup` set the trail shows in place of the list. `view=issues` and `issue=<n>` are read as the new names, so older links work. Alternative: a route of its own. Rejected, because the design keeps the shared header and switch.

### D2. Three components and one pure module
`FollowUpsView` reads the URL and data, `FollowUpRow` draws a row, `FollowUpTrail` draws the steps. `web/src/lib/followUps.ts` holds the pure parts: labels, age text, row wording, which actions a status allows, and the steps. Row and trail use the same action list, so they cannot differ.

### D3. The server decides, the page shows
After an action the page shows the answer's follow-up and keeps its `action_id` for Undo. It does not guess the new status. The Undo line stays until the next action or a filter change.

### D4. Tooltips
The repo's own tooltip is used, linked to the button with `aria-describedby`, so it is read by a screen reader and shown on focus. Reasons for a disabled action are plain text beside it.

### D5. Continue and manual link, for now
Continue copies the handover prompt, or the follow-up's title and number for the other kinds, and shows the Copied line. `I continued this in…` opens the existing `LinkSessionDialog`. Changes 3 and 5 replace both, so neither is restyled here.

### D6. Numbers are shown without "number proposed"
The design marks the numbers as proposed. They exist since change 1, so the mark is not drawn.

### D7. Undo after every action
The design offers Undo on the message after Reopen and Undo link too, which change 1 could not do. `reopened` becomes a step that Undo may take back. `POST /api/follow-ups/{id}/restore` with the `action_id` puts an undone link or pickup back: it clears `undone_at` on the events that one undo marked, and only while no newer event or undo exists on the follow-up. A new column `follow_up_events.is_restorable` says so: an undo sets it on its events, and any later event or undo clears it. Times cannot decide it, because two may be equal and a pickup is dated at its session's start. A store made by change 1 gets the column when it is opened. Alternative: link the session again. Rejected, because a pickup found by the Ledger would then read as linked by the user.

### D8. Differences from the design that stay
The design review of task 4.2 found these, and they stay:

- List and trail share one message after an action, with Undo in it. The design words it a little differently on the trail and puts Undo in the action row there.
- A handover row names its session even when the title is the same, because the spec asks for the link.
- A handover row has no note line: a handover's text is behind Read handover, and its follow-up has no note.
- A Done trail offers Reopen as the row does.

## Risks / Trade-offs

- [The design's mock text differs from real data, such as very long titles] → rows wrap; the reviewer checks a long title.
- [MCP clients still call the old tool name] → the wiki and the release notes name the new one. No alias is kept, because the tool was marked as proposed.
