# Frontend: follow-ups page

This page explains how the Follow-ups view of Manage Sessions is built (the list, the trail of one follow-up and the actions they share) and the dialogs that make, continue and link follow-ups. Read it before changing them. What the user sees is in [Guide: follow-ups](../../user-guide/navigating-the-ledger/Follow-Ups.md), and the routes are in [Backend: API routes](../backend/API-Routes.md#follow-ups).

> Requirements live in `openspec/specs/follow-ups/spec.md` and `openspec/specs/web-dashboard/spec.md`. This page describes how the code meets them, not what it must do.

## Files

| File | What it does |
|---|---|
| `web/src/components/sessions/FollowUpsView.tsx` | Reads the URL and the data; draws the list, or the trail when a follow-up is named |
| `web/src/components/sessions/FollowUpRow.tsx` | One row, plus the kind and status badges, the session name and the action buttons the trail also uses |
| `web/src/components/sessions/FollowUpTrail.tsx` | The steps of one follow-up and its handover note |
| `web/src/components/sessions/LinkedIssues.tsx` | The Linked issues section of the trail |
| `web/src/components/sessions/IssueLine.tsx` | The line about linked issues on a row |
| `web/src/components/sessions/IssueParts.tsx` | What the section and the line share: Check status, the failure and no-network lines with Try again, the offer and the announcement |
| `web/src/components/sessions/useIssueCheck.ts` | What the status check of one follow-up's issues is doing and last did |
| `web/src/lib/linkedIssues.ts` | The pure rules and words for linked issues |
| `web/src/components/sessions/useFollowUpActions.tsx` | The requests, the message with Undo, the failure text, its focus, the Continue dialog and the session picker |
| `web/src/components/sessions/FollowUpSuggestion.tsx` | "Continued in X?" on a row and on the trail |
| `web/src/components/sessions/SessionPickerDialog.tsx` | "I continued this in…": picks any session to link |
| `web/src/components/sessions/OldHandoversBanner.tsx` | The count of old handovers above the Waiting list |
| `web/src/components/sessions/ClearHandoversDialog.tsx` | The checklist that marks old handovers done, and its undo |
| `web/src/lib/followUps.ts` | The pure rules: labels, wording, the URL, which actions a status allows and the trail's steps |
| `web/src/components/sessions/FlagDialog.tsx` | The one dialog of Flag, with `web/src/lib/flagDialog.ts` for its choices and words |
| `web/src/components/sessions/ContinueDialog.tsx` | Continue, with `web/src/lib/continueDialog.ts` for its words; `handoverContinue` there picks what a card or row continues |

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
| Mark done, Reopen, a link, a removed suggestion | `POST .../undo` with the answer's `action_id` |
| Undo link | `POST .../restore` with the link's `action_id` |

`useFollowUpActions` holds that for both places. After Undo the list focuses the row that came back, and the trail shows "Undone. It is <status> again." and focuses that line. The message is dropped when the status, the kind or the named follow-up changes.

`actionsFor` gives the row and the trail the same buttons, and a note that equals the title is drawn once. `trailSteps` gives the steps: flagged or handed over (one per flag when an older follow-up has several), continued, and done. A Done follow-up that no session continued has no middle step. A Done one with no `done` step reads "because it was picked up".

Opening a trail moves the focus to its heading, and Back to Follow-ups returns it to that row's title, or to the page heading when the row is gone. A page loaded on a trail moves nothing. On another device the note view is headed "<title>: handover note"; on a narrow screen its buttons stick above the bottom bar.

The note is read with `useHandover` from `GET /api/sessions/{id}/handover?file=`, only when Read handover is pressed. A deleted session takes its handover with it, so the trail then says the note is gone and offers no button. A read-only device can read the note too.

## Linked issues

The trail draws `LinkedIssues` between its note or quote and its steps, for every kind and status. The section adds, removes and restores with the issue routes and reuses `LinkIssuesField` for adding. Each answer carries the follow-up, which the hooks put in the query cache, so the list shows the same. The removed issue behind Undo is held by `FollowUpTrail`, so that reading a handover note keeps it.

`useIssueCheck(followUpId)` holds whether a check runs, whether the last one reached no server, why the Ledger gave no answer, whether the offer was put off and what to announce. These are about this page only, so they live in the query client under `["issue-check", id]` and are gone after a reload. Living there, they survive leaving the trail and coming back, and a check still settles when its view is gone. The trail and each row call the hook with the follow-up's number, so they share this state: a running check shows as busy on both, and Not now on one holds on the other. A row's check leaves the other rows alone.

`FollowUpRow` draws `IssueLine` under its note, and it draws nothing without issues. The words of the line are `issueLine` in `linkedIssues.ts`. The row holds no state of its own about issues: it calls the hook and passes the check, the offer and Mark done to `IssueLine`, and passes nothing on a device that may not act. See why on the trail is the same link as the title.

Only a button calls the check. It stays enabled with `aria-disabled` while it runs, because a disabled button loses the focus.

`offersDone` decides the offer. While it shows, the row and the trail leave `done` out of `FollowUpActions`, so there is one Mark done, and the offer's calls the same `onDone`, which links a suggested session too.

## Read only on another device

`FollowUpsView` works `readOnly` out once from `useMeta().is_local`, never from the width, and passes it to the row and the trail. It is undefined until the answer arrives: then no action, reason or read-only line shows.

| `readOnly` | What shows |
|---|---|
| false (this PC, at any width) | Every action |
| true | The line at the top in place of the lead. A row shows the reason with the buttons of `offActions` turned off, and its line about issues has no button; the trail shows no action, only Read handover and one line that only the PC can act, and its Linked issues section has no button and is left out without issues. The empty list says flagging happens on the PC and has no button |

On a row, `offActions` keeps Continue, I continued this in…, Mark done and Reopen of what `actionsFor` allows; `FollowUpActions` draws them off when given `offReason`, the id of the `OffReason` line. Undo link and Undo are left out, as are the suggestion, the old-handovers banner, its checklist and a note's Flag button. The server refuses every write from another device regardless.

## Narrow window

A narrow window shows this view alone, without the view switch or the session card: see [Frontend: shell and theme](Shell-And-Theme.md). The same components serve both widths: CSS does the layout, and the width class only changes content. `SessionName` draws text in place of a link, the trail and the checklist say once to open this on a wider screen, Open session does not show, and the empty list has no Timeline button.

The flag, Continue, picker and checklist dialogs are full-screen sheets there: see [`ConfirmDialog`](Shared-Components.md#confirmdialog).

## Suggestion

A follow-up carries `suggestion` (the session, when it started, one shared file's name and the number of shared files) or null. The page only draws it; the server works it out on each read.

| Button | Request |
|---|---|
| Yes, link it | `POST .../link` with the suggested `session_id` |
| No, keep waiting | `POST .../dismiss` with it |
| Mark done, while a suggestion shows | `POST .../done` with `link_session_id`, one action for Undo |

The line "Suggestion removed. Still Waiting." stands where the suggestion was, not above the list: `removedLine` of `useFollowUpActions` draws it on the row and the trail, and the trail draws its Undo (`removedUndo`) with the other buttons. A 409 on a request that named the suggestion reads "The suggestion changed"; the mutation hooks load the list again after any answer. A failure line takes the focus. Why this match opens the trail with `{focusSuggestion: true}` as router state, and the trail focuses the reason (`whyText`). `FollowUpSuggestion` is drawn on this PC only.

## Old handovers

`oldHandovers` is the one rule: a Waiting handover whose `waiting_since` is over `OLD_HANDOVER_HOURS` (168) before the page's clock, which moves when the list is loaded. `FollowUpsView` passes the result to the banner and to `ClearHandoversDialog`, so they agree.

`oldHandovers` also sorts them, the one that has waited least first, and the result and after-Undo lists keep that order. A result names at most three titles.

A ticked row that leaves the list while the dialog is open is named in a status line, except while saving and after, when the rows are the ones the user closed. The list takes the height the window has left, and `useHiddenEdges` shades the edge past which rows are hidden. Its row tooltips are `HintTip floating`.

The dialog takes its ticks from the suggestions once, when it opens. Later loads change the rows, not the ticks. It sends `link_session_id` only for a row that shows a suggestion. Not the same work is the single `dismiss` request, and its Undo is the single `undo` route.

| Action | Request |
|---|---|
| Mark N done | `POST /api/follow-ups/done` with `{items}` |
| Undo on the result | `POST /api/follow-ups/undo` with the answer's `action_id` |

Both hooks resolve once the follow-up views are loaded again, so the banner is current when the dialog closes. A 409 with `conflicts` unticks those named. Open session is a link with `target="_blank"`. On close the focus goes to the banner's button, else the first row, else the view.

## Session picker

`SessionPickerDialog` takes only the follow-up's number and finds it in `useFollowUps`, since a card or an All-list row does not know its kind. It asks `GET /api/transcripts` with `first_project`, `search_names`, `sort=updated_at` and the search, 20 rows at a time, 300 ms after the last keystroke; Load more asks for the next 20. It leaves out the handed-over session of a handover. `linkEffect` words what linking does for each kind and status. A 404 on linking shows "Not linked." with Back to the sessions.

The list and the trail pass `onLinked`, close the picker and say what happened themselves. The session card, the All-list menu and the Timeline menu do not: the picker stays open on a result step with the message (`actionMessage`, `linkNext`), Undo, View in Follow-ups and Close. The link and Undo mutations resolve only once the follow-up views are loaded again, so the page behind is current when it closes. `CardDialogs` keeps the follow-up's number from the opening, since a linked handover is no longer one to continue.

After Close the focus goes back to the opener. When that is gone or off, `SessionDialog` gives it to the card's Continue or Hand over, else the Close button; `TimelineView` to the card's main action, its "…" button, else the first band's heading; `AllList` to the list.

A link reads "linked when you marked it done" on the trail when it shares its `action_id` with the Mark done. A linked bookmark stays Waiting and offers Undo link.

## Flag dialog

`FlagDialog` takes a `FlagSource` (session, message, checkpoint row or note) and reads it once, so nothing the page does later can move the flag. Its step is one value: choose, estimate, running, saved or failed. `choicesFor` decides which of Fix later, Bookmark and Hand over are offered and why Hand over is off. `FlagDialog.tsx` holds the state and the calls; `FlagForm.tsx` draws the first step, `LinkIssuesField.tsx` the existing issues, `FlagIssueFields.tsx` the GitHub issue and `FlagResult.tsx` the running, failed and saved steps. `dialogIcons.tsx` has the alert and status icons of this dialog and Continue.

| Source | Save route |
|---|---|
| Session | `POST /api/follow-ups` |
| Message | `POST /api/sessions/{id}/message-flags` |
| Checkpoint row | `POST /api/sessions/{id}/checkpoint-flags` |
| Note | `POST /api/notes/{id}/flag` |

For Fix later and Bookmark, existing issues are linked with `LinkIssuesField`. It is a controlled component that reads nothing: it takes the draft, the reason, the announcement and the handlers, and moves the focus after a Remove. `FlagDialog` holds the issues, the draft and the reason, so they survive a change of choice and a failed save. The server alone reads the text (`POST /api/issue-links/read`), with the session's project, and `GET /api/issue-repo` names the repo for the hint. The words are in `web/src/lib/linkedIssues.ts`.

A save first reads the text left in the field. Anything refused stops it with the focus on the field, and the save button stays off while this runs. The issues then go as `issue_links`, in the same request as the flag.

A new GitHub issue starts in the session's own project. When that project is not in the list, or has no GitHub repo, the choice starts at "Choose a repo", and saving without one saves nothing.

A GitHub issue goes in the same request as `github_issue`, drafted by `POST /api/follow-ups/draft`. A title or body the user typed over is never replaced. After a refusal, Try again calls `POST /api/follow-ups/{id}/github-issue`.

Hand over sends `{note, point}` to the estimate and write routes. The dialog then asks `GET /api/sessions/{id}/handover/run` every 2 s (`useHandoverRun`). A null run after a start means the server was restarted. The server keeps the run going when the dialog is closed; the card's own Retry then starts a plain handover, without the note and point.

The dialog is held by the view that outlives the thing flagged: `TimelineView` for cards and checkpoint rows, since a card that changes band is drawn anew. View in Follow-ups opens the list and passes `{focusFollowUp: id}` as router state, so `FollowUpsView` focuses that row once it has loaded.

## Continue dialog

`ContinueDialog` asks `POST /api/follow-ups/{id}/prompt` once per opening (`useContinuePrompt`). That request writes the note file, so it is local only: a remote device never sends it, and its Continue buttons are off. The answer gives the prompt, the folder and `same_session`; the resume command is built with `resumeCommandText`. Copying sends nothing to the server.

A card or an All-list row offers Continue from `handover.follow_up`, so there is none while that follow-up could not be made or once it is Done. `handoverContinue` holds that rule.
