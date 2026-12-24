# Frontend: follow-ups page

This page explains how the Follow-ups view of Manage Sessions is built: the list, the trail of one follow-up and the actions they share. Read it before changing them. What the user sees is in [Guide: follow-ups](../../user-guide/navigating-the-ledger/Follow-Ups.md), and the routes are in [Backend: API routes](../backend/API-Routes.md#follow-ups).

> Requirements live in `openspec/specs/follow-ups/spec.md` and `openspec/specs/web-dashboard/spec.md`. This page describes how the code meets them, not what it must do.

## Files

| File | What it does |
|---|---|
| `web/src/components/sessions/FollowUpsView.tsx` | Reads the URL and the data; draws the list, or the trail when a follow-up is named |
| `web/src/components/sessions/FollowUpRow.tsx` | One row, plus the kind and status badges, the session name and the action buttons the trail also uses |
| `web/src/components/sessions/FollowUpTrail.tsx` | The steps of one follow-up and its handover note |
| `web/src/components/sessions/useFollowUpActions.tsx` | The requests, the message with Undo, the failure text, its focus and the link dialog |
| `web/src/components/sessions/LinkSessionDialog.tsx` | Picks the live session to link |
| `web/src/lib/followUps.ts` | The pure rules: labels, wording, the URL, which actions a status allows and the trail's steps |

## URL

| Parameter | Meaning |
|---|---|
| `view=followups` | The view |
| `status` | `waiting` (left out), `picked-up` or `done` |
| `kind` | `fix-later`, `bookmark` or `handover`; left out for All |
| `followup=<n>` | Show the trail of FU-n in place of the list |

`view=issues` and `issue=<n>` are read as `view=followups` and `followup=<n>`, so older links work. Links from a session card, the Timeline and the Progress report are written by `showFollowUpsSearch`. The way back from a trail is `withChoices`, which keeps `status` and `kind`.

## Current design

`useFollowUps` reads `GET /api/follow-ups` every 3 s, and both the list and the trail are drawn from that list, so there is no request for a single follow-up. A number that is not in it shows "There is no follow-up FU-n" with a link to the list.

The server decides the new status. The mutation hooks put the answer's follow-up into the query cache, and the page words its message from it (`actionMessage`). Undo depends on the action:

| Action | Undo sends |
|---|---|
| Mark done, Reopen, a link | `POST .../undo` with the answer's `action_id` |
| Undo link | `POST .../restore` with the link's `action_id` |

`useFollowUpActions` holds that for both places. After Undo the list focuses the row that came back, and the trail shows "Undone. It is <status> again." and focuses that line. The message is dropped when the status, the kind or the named follow-up changes.

`actionsFor` gives the row and the trail the same buttons. `trailSteps` gives the steps: flagged or handed over (one per flag when an older follow-up has several), continued, and done. A Done follow-up that no session continued has no middle step. A Done one with no `done` step reads "because it was picked up".

The note is read with `useHandover` from `GET /api/sessions/{id}/handover?file=`, only when Read handover is pressed. A deleted session takes its handover with it, so the trail then says the note is gone and offers no button. A remote device (`useMeta().is_local` false) gets no actions, and can still read the note.
