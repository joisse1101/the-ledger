# Design

## Context

See proposal.md for why. `DesktopOnly.tsx` replaces the whole Sessions page under 640 px. The page already knows whether it runs on the PC, and shows PC-only reasons for Claude actions. The server checks locality in every write route.

Design files: `followups-list-default-mobile`, `followups-trail-default-mobile`, `followups-continue-default-mobile`, `followups-picker-default-mobile`, `followups-cleanup-default-mobile`, `followups-list-empty-mobile`, `followups-list-readonly-mobile`, `followups-list-readonly-desktop`, `LivePhone` and frame 3 of `States` (all `.dc.html`).

## Goals / Non-Goals

**Goals:** one set of components for every width and device.

**Non-Goals:** changes from another device (the locality rules stay), a session card on a phone, a bottom-bar entry for Follow-ups, and the two `/handover` lines (change 8).

## Decisions

### D1. Width and device are two separate things
A narrow window on the PC keeps its actions; a tablet or a second PC on the network is read only at any width. The layout comes from CSS and the existing width class. `readOnly` comes from the server's answer about this device, and is passed down once from `FollowUpsView`. Alternative: treat a phone width as read only. Rejected, because the design draws both cases.

### D2. The notice asks which view it is
`DesktopOnly` wraps the page in the router today. For Sessions it now lets `view=followups` through, and the page mounts only that view, so nothing else is fetched. Leaving Follow-ups on a phone goes back to Live.

### D3. Dialogs are sheets on a phone
They use the full-screen pattern of the session card on a phone, with the same components and focus rules.

### D4. Read only leaves out, or turns off
An action the design draws as off is shown with its reason. A question that only the PC can answer (suggestion, banner, checklist) is not shown. Prompts are not requested there, because asking for one writes a file.

### D5. Choices the design leaves open
- On another device a row shows, turned off, the actions it would have on the PC. Reopen therefore shows only on what the user marked done, where the design draws it on every Done row.
- Undo, Undo link and the flag button of a note do not show on another device. They are writes too.
- On a narrow screen there is no session card. Session names are text, with one line that says where to open them, and Open session does not show, on the trail and in the checklist too.
- The empty list of another device says where to flag, and offers no button that does nothing there.
- One sentence sends the reader to a wider screen everywhere, once per view. The design also says "Widen this window", which does not help on a phone.
- A sheet has a close button in its title bar. The dialog designs have none, but a phone has no Escape key.
- A Waiting trail keeps the step "Not continued yet" on another device, as on the PC.
- Button labels may wrap, so that 320 px fits.
- Leaving Follow-ups on a phone is the bottom bar's Live tab. No design file draws another link.

## Risks / Trade-offs

- [The handover note is read over the network] → it already can be, under the same sign-in. No new route is opened.
- [Two layouts drift apart] → one component per part, with tests at both widths.
