# Guide: Follow-ups

See everything you flagged to come back to, where each piece of work went, and what to do next.
A [follow-up](../../Glossary.md#follow-up) is one such thing. A flag on a session, message, checkpoint or note makes one, and so does a handover.

| I want to | Do this |
|---|---|
| See what is still waiting | Open **Manage Sessions**, then **Follow-ups** |
| Read where one went | Select its title |
| Carry on with it | Press **Continue** and copy the prompt or the command |
| Flag something | Press **Flag** on a session or a note, or the flag on a message or checkpoint |
| Link an existing issue | While flagging, paste it under **Link existing issues**, or press **Link an issue** on a trail |
| See whether its issues are closed | Press **Check status** on its row or trail |
| Say which session did the work | Press **I continued this in…** |
| Close it | Press **Mark done** |
| Close many old handovers | Press **Review old handovers** |
| Take the last action back | Press **Undo** on the message that appears |

## On a phone

In a narrow window, open Follow-ups from the **Follow-ups** row on the [Live sessions](Live-Sessions.md#open-follow-ups-from-a-phone) page. It shows without the view switch. Session names are plain text there: open the Ledger on a wider screen to see a session. The dialogs fill the screen, with a close button at the top. A device other than the PC that runs the Ledger can only read it: see [On another device](#on-another-device).

## On another device

A phone, tablet or second PC that opens the Ledger through [Remote access](Remote-Access.md) can read your follow-ups and change nothing. The width of the window makes no difference: the PC's own browser keeps every button when you narrow it.

1. Read the line at the top: "Read only on this device. You can look here. To act, open the Ledger on the PC it runs on."
2. Choose a **Status** and a **Kind**, and select a title to read its trail. Linked issues show there with their last known status and check time, and no button. A row in the list shows their counts and check time, also without a button.
3. For a handover, press **Read handover** to read the note, when it was written and its file name, then **Back to the trail**.
4. In the list, **Continue**, **I continued this in…**, **Mark done** and **Reopen** are shown but off, with "Only on the PC the Ledger runs on." above them. A trail shows no action buttons, only a line that says only the PC can act on it.

There is no **Undo link**, suggestion, count of old handovers or checklist there.

## Flag something

**Flag** on a session or a note, and the flag on a message or a checkpoint, all open the same dialog. Only a browser on the PC that runs the Ledger shows them.

1. Read what is named at the top: the thing you flag, and its session, project and status.
2. Choose **Fix later**, **Bookmark** or **Hand over**. A note and a session that is already Handed over are not offered **Hand over**. It is off, with the reason, while the session is Working or needs an answer.
3. Write a note if you like. It can be any length.
4. For a Fix later or a Bookmark you can link issues that exist. See [Link issues while flagging](#link-issues-while-flagging).
5. For a Fix later you can tick **Also create a GitHub issue**, choose the repo and check the title and body. Anyone who can see the repo can see the issue. The repo starts as the project's own; when the project has none, choose one.
6. Press the button, which names what it does. Nothing is saved before this click, and **Cancel** or Esc keeps nothing.
7. Read what was saved, then press **Close** or **View in Follow-ups**.

**Hand over** shows about how many tokens the run sends first. Claude runs only after you press **Write handover**. You can close the dialog or leave the page while it writes. From a message or a checkpoint it hands over the whole session and records that point as where you stopped. "Not written." gives the reason and offers **Try again**.

If saving fails, the dialog stays open with your choice, note and added issues and says "Not saved." If GitHub refuses, the follow-up is still saved, and **Try again** creates only the issue.

## Link issues while flagging

A Fix later or a Bookmark can point at GitHub or GitLab issues that already exist. Hand over cannot.

1. Under **Link existing issues (optional)**, type or paste an issue link. A number such as `#123` also works when the line under the field names a repo. Several entries can be separated by spaces or commas.
2. Press **Add** or Enter. Each issue is listed with a **Remove**.
3. Save the flag as usual. Text still in the field is added first.

An entry that is not an issue, or is listed already, stays in the field with the reason, and nothing is saved until you fix or delete it. The status of an issue is checked later, only when you ask.

## Kinds and statuses

The kind says what the follow-up is.

- **Fix later**: something to fix.
- **Bookmark**: something to look at again.
- **Handover**: a handover note for the next session. See [All sessions](All-Sessions.md#what-a-handover-creates).

The status says where it stands.

| Status | Meaning |
|---|---|
| **Waiting** | Flagged or handed over, and no session has continued it |
| **Picked up** | A session continues it, and you have not marked it done |
| **Done** | You marked it done, or a session continued a handover |

## Read the list

The number on the **Follow-ups** tab counts the Waiting ones.

1. Open **Follow-ups**. It shows the Waiting follow-ups of every kind, newest first.
2. Choose **Waiting**, **Picked up** or **Done** under **Status**.
3. Choose **All**, **Fix later**, **Bookmark** or **Handover** under **Kind**. The counts under Status follow the kind.
4. Read each row: its kind, status, number (such as FU-12), age, title, project, note, and where it was flagged or when it was handed over.
5. Select the session's name to open it at the place you flagged.
6. Read "Continued in" or "Linked to" for the session that carries it on, and whether the Ledger or you linked it.

"Nothing matches" means other follow-ups exist, so choose another kind or status. "No follow-ups waiting" offers **Open Timeline**, where you can flag a session. A narrow window says to widen it first, and another device says that flagging happens on the PC.

## Linked issues on the list

A row with linked issues says how many there are, what the last check found and when, such as "2 issues: 1 open, 1 closed · checked 2 h ago". Closed as not planned counts as closed, and an issue linked after the last check counts as not checked. Before any check it says "not checked yet". A row without linked issues says nothing about them.

**Check status** on the row asks about the issues of that follow-up only, and the row keeps its last counts until the answer is there. Opening, filtering or reloading the list asks nothing, and there is no button that checks several follow-ups at once. When an issue could not be checked, **See why on the trail** opens the trail with the reason. When no server could be reached, the row says so and offers **Try again**.

Once every issue is closed and the follow-up is not Done, the row says so and offers **Mark done** and **Not now**, in place of its usual **Mark done**, as [the trail does](#mark-done-when-every-issue-is-closed). Another device sees the counts, the time and the link to the trail, and none of these buttons.

## Act on a follow-up

Point at a button, or tab to it, to read what it does. These buttons work only in a browser on the PC that runs the Ledger. See [On another device](#on-another-device).

1. Press **Continue** to carry on with it. See [Continue a follow-up](#continue-a-follow-up).
2. Press **I continued this in…** to say where you did the work. See [Link the session yourself](#link-the-session-yourself).
3. Press **Mark done** to close it, or **Reopen** to set a Done one back to Waiting.
4. Press **Undo link** to take the continuing session off.

After each of these a message says what happened and offers **Undo**. It stays until your next action or until you choose another status or kind. If the change cannot be saved, the page says "Couldn't save the change" with the reason, and the follow-up stays as it was.

## Answer a suggestion

For a Waiting handover the Ledger may ask "Continued in ...?". It names a session of the same project that started after the handover and edited a file that the handed-over session also edited. Nothing is linked until you answer.

1. Press **Why this match** to read, on the trail, when that session started and which file both edited.
2. Press **Yes, link it** to link it. The handover moves to Done.
3. Or press **No, keep waiting**. The row says "Suggestion removed. Still Waiting.", and that session is not suggested for it again unless you press **Undo**. Another session can still be suggested later.

**Mark done** on a follow-up that shows a suggestion also links that session, and its tooltip says so. One **Undo** takes back both. If the suggestion changed in the meantime, the page says so, changes nothing and loads the list again. Another device shows no suggestion.

No suggestion does not mean that nobody carried on:

- A session whose transcript was already deleted is never suggested.
- Files changed only by shell commands are not seen.

## Clear old handovers

A handover is old once it has waited more than 7 days, counted from its latest handover note. The **Waiting** list then says how many there are, under the kinds **All** and **Handover**. Another device shows neither the count nor the checklist.

1. Press **Review old handovers**. It lists the newest first, and opening it changes nothing.
2. Check the ticks. Those with a likely continuation are ticked, the others are not. **Select all** ticks or unticks every row.
3. Press **Open session** to check a likely session in a new tab. Your ticks stay.
4. Press **Not the same work** if the match is wrong. It is saved at once, the row is unticked, and **Undo** puts the match back.
5. Press **Mark N done**. Each ticked handover moves to Done, linked to the session shown on its row. No session or note is deleted.
6. Read what was done, then press **Back to Follow-ups**, or **Undo** to put them back to Waiting without the links. Undo is offered only here, and it leaves alone a handover that you changed since.

If a ticked handover stops being Waiting while the list is open, a line names it and it leaves the list. If you press the button just as one stopped being Waiting, or its likely session changed, nothing is marked done. The dialog names them, loads the list again and keeps your other ticks. If saving fails, your ticks are kept.

## Link the session yourself

1. Press **I continued this in…**. Sessions of the same project come first, each with its project and when it was last active.
2. Choose one, or type a title or project under **Search sessions**. **Load more** shows the next ones. **Clear search** empties the box.
3. Press **Link this session**. It is off until you choose, and its tooltip says what happens to the follow-up.

From the list or the trail the dialog closes and a message offers **Undo**. From a session card or a "…" menu it stays open, says what was linked and what comes next, and offers **Undo**, **View in Follow-ups** and **Close**.

A linked bookmark stays Waiting until you press **Mark done**, and **Undo link** takes the link off.

The session that wrote a handover is not listed for that handover. If the chosen session was deleted meanwhile, the dialog says "Not linked." and **Back to the sessions** shows the list again.

## Continue a follow-up

**Continue** is on every follow-up that is not Done, and on a handed-over session's card and row. It needs the PC that runs the Ledger.

1. Press **Continue**.
2. Choose **In a new session**, a fresh start that reads the note, or **In the same session**, which keeps the whole conversation.
3. Press **Copy prompt** or **Copy resume command**. Copying changes nothing.
4. Paste the prompt into a new Claude Code session, started in the folder the dialog names. Paste the command in a terminal.
5. Press **Back to Follow-ups** to close the dialog, or **Copy again**.

What happens next depends on the kind:

- A **Handover** closes by itself when the session starts.
- A **Fix later** becomes Picked up when a new session starts from its prompt. Press **Mark done** when the fix is finished. Carrying on in the same session does not change its status.
- A **Bookmark** keeps its status until you press **Mark done**.

For a Fix later or a Bookmark, pressing **Continue** saves a note file named `followup-...` in the project's Claude Code memory folder, and the prompt tells the new session to read it. If it cannot be saved, the dialog says so and the prompt holds the note itself.

The prompt of every kind lists each [linked issue](#linked-issues-on-the-trail) with GitHub or GitLab, the repo, the number and the full link, and so does the note file. Issue titles are left out, because other people write them.

| The dialog says | It means |
|---|---|
| Off: the original session was deleted | Only a new session is possible |
| Off: the folder it started in no longer exists | Only a new session is possible, and its prompt gives the note's full path |
| Still open in your terminal | Carry on in that terminal |
| The browser refused the clipboard | Select the text and copy it by hand |

## Read the trail

1. Select a follow-up's title.
2. Read its steps: where it was flagged or handed over, where it was continued, and when it was done, each with the time and who did it. A step that has not happened reads "Not continued yet" or "Not done yet".
3. Read the notes and the [linked issues](#linked-issues-on-the-trail), when it has them. An older follow-up made from several flags lists each one with its own note.
4. For a handover, press **Read handover** to see the note, when it was written and its file name. Press **Back to the trail** to return. A note goes away with its deleted session, and the trail says so.
5. Select **Back to Follow-ups** to return to the list with the same status and kind.

The address of a trail can be saved or shared, and it opens the same follow-up again. An older link to the Issues view opens Follow-ups.

## Linked issues on the trail

The trail of every follow-up lists the GitHub and GitLab issues linked to it under **Linked issues**. Each shows its server, repo and number as a link that opens in a new tab, its title once a check returned it, and its status.

### Link and remove

1. Press **Link an issue**, type or paste one or more links or numbers, and press **Add** or Enter. The line under the field names the repo a number stands for. An entry that was not taken stays in the field with the reason. **Cancel** closes the field.
2. Press **Remove** to take an issue off. Nothing changes on GitHub or GitLab.
3. Press **Undo** to put it back in its place. Another removal replaces this Undo, and leaving the trail drops it.

### Check the status

Only **Check status** asks GitHub or GitLab, for every issue of this follow-up. Opening or reloading the page asks nothing, and shows what the last check saved. The button reads "Checking…" until the answer is there.

| Status | Meaning |
|---|---|
| Not checked | No check has asked about it yet |
| Open | It is open |
| Closed | It is closed |
| Closed as not planned | It was closed without being done (GitHub only) |
| Couldn't check | The last check of this issue failed, for the reason under it |

| The reason | What to do |
|---|---|
| No access, or the issue was not found. | Check that it exists and that your account can see it |
| The GitHub (or GitLab) command-line tool is not installed or not signed in. | Install `gh` or `glab` on the PC and sign in |
| The server could not be reached. | Check the network, or that the server is up |
| The check did not work. Try again later. | Press **Check status** again later |

When no server could be reached, the section says "Couldn't reach GitHub or GitLab. The last known statuses are shown." and offers **Try again**. When the Ledger itself does not answer, it says that the Ledger could not be reached.

### Mark done when every issue is closed

Once every linked issue was checked and is closed, in either way, the section says so and offers **Mark done** and **Not now**, in place of the Mark done among the trail's buttons. Nothing is marked done until you press it. **Not now** hides the offer until the next check.

## Checked and unchecked

- Checked: the steps above against `FollowUpsView.tsx`, `FollowUpRow.tsx`, `FollowUpTrail.tsx`, `FlagDialog.tsx`, `ContinueDialog.tsx`, `FollowUpSuggestion.tsx`, `LinkedIssues.tsx`, `IssueLine.tsx`, `IssueParts.tsx`, `SessionPickerDialog.tsx`, `OldHandoversBanner.tsx`, `ClearHandoversDialog.tsx` and their tests.
- Unchecked: not clicked through in a running browser.

## More detail

- [Frontend: follow-ups page](../../contributing/frontend/Follow-Ups-Page.md) explains how the view is built.
- `openspec/specs/follow-ups/spec.md` and `openspec/specs/follow-ups-view/spec.md` hold the requirements.
