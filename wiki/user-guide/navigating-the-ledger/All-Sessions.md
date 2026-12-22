# Guide: All sessions

Find any past or present Claude Code session, read what it did and delete a transcript you no longer want.
A session is one conversation with Claude Code. See [Glossary](../../Glossary.md#session).

## Search

1. Open **Manage Sessions** in the top bar. The page is titled "Sessions". On a phone the tab is called Sessions.
2. Click the box labelled "Search sessions". Its hint reads "Search sessions"; hover it to see that it searches the session ID, last message and prompt.
3. Type text. The list updates a moment after you stop typing.

## Filter

1. Click **Project**, **Version**, **Branch** or **Worktree** above the list.
2. Tick one or more values. A number on the button counts what you picked.
3. Combine filters. A session must match all of them.
4. Read "No values yet" as a filter with nothing to offer.
5. Read "No sessions match the current filters." when nothing matches.

## Filter by status

Beside the **Filters** button a **Status** row shows four options, each with the number of sessions behind it: **All**, **Ongoing**, **Handed over** and **Ended**. It stays visible while the filter panel is closed.

1. Click an option to show only those sessions. **Ongoing** means Working, Working in background, Needs you and Your turn.
2. Read **Handed over** as sessions with an open handover, whether or not their process still runs. **Ended** is sessions whose process stopped and have no open handover.
3. Know that a session whose state the Ledger cannot read has no status and shows only under **All**.
4. Know that your choice is shared with the Timeline and the Progress report, and that **Clear** resets it. It is counted in the Filters button's number and named in the summary beside it.

## Sort

1. Click a column header to sort by it. Click it again to reverse the order.
2. On a phone, use the **Sort by** menu and the up or down arrow button instead, because cards have no headers.
3. The list starts with the most recently updated session first.

## Read the list

- Columns include Project, Title, Updated, Started, Messages, Cost, Context, Model, OpenSpec, Version, Branch, Worktree, Session ID, Live and Actions.
- A **Live** badge marks a session that is running now. An ended session shows an **Ended** badge; a row whose status cannot be read shows no badge.
- A `*` beside a cost marks an estimate. Hover it for what it leaves out.
- Below the list, "Showing N of M" tells how many you see. Click **Load more** for the next page.

## Copy the command to resume a session

The **Actions** column holds one small button on each row, **Copy resume command**. It is not shown on a session that is Working or Working in background, because that session is still running. Every other row has it, on the PC and on another device.

1. Click the button on a row. It changes to a check mark for about two seconds.
2. Open a terminal and paste. Two lines go in: `cd` into the folder the session was started in, then `claude --resume` with the session ID.
3. Run them to carry on with that session in Claude Code.
4. Read "Folder no longer exists" and a greyed-out button as a folder that was deleted. Nothing is copied.

The same button is on a Timeline card and under the title of an opened session, where the exact two lines are shown.

A session with a handover also has **Copy resume prompt**, which copies a short prompt for a new session that points to the handover file instead of the session's folder.

## Summarise and write handovers on request

The Ledger never calls Claude on its own: no timer starts a summary or a handover. Each one starts only when you press a button and confirm. The buttons work on the PC that runs the Ledger only; on another device they are off and say "Only on the PC the Ledger runs on."

On a Timeline card, **Summarise** writes a short summary of what the session did, and **Write handover** writes a handover note for the next session (on a handed-over card it reads **Write handover again**).

1. Press **Summarise** or **Write handover** on the card.
2. Read the confirmation. It names the model (Claude Haiku for a summary, Claude Sonnet for a handover), about how many tokens it sends and the most it replies with, and it warns that this counts against your Claude plan. "About" means characters divided by 4, worked out without calling Claude.
3. Press the confirm button, or **Cancel** to run nothing.
4. Read the card. It shows Running, and you can leave the page. It then shows Done, or a failure with a **Retry** that asks you to confirm again.

A button can be off, and the reason is written next to it. "A turn is running. Wait until it ends." means the session is Working or Working in background. "Answer the question first." means the session is Needs you. "Nothing new since the last summary" means there is nothing to add.

## What a handover creates

When a handover is written, the Ledger also makes an issue named "Resume: " and the session's title. It costs no extra Claude call. It follows the work: it starts as **Handed over**, and moves to **Resumed** when the Ledger sees the work carried on, either in the same session (it took new messages) or in a new session whose first prompt carries the handover's file name or the issue number. Press **Copy resume prompt** on a handed-over card, row or issue and paste it into a new Claude Code session to start that new session from the handover. If the Ledger does not notice, press **Link a live session** on the issue and pick the session; **Remove link** takes a wrong one out again.

Under Issues, select the issue to read its trace: when the handover was written, where it was resumed and how it was found, any handover written again, and when you resolved it. **For tools (proposed)** shows the same facts as plain text with **Copy as text**. The issue never closes by itself: when its session ended, a hint says so and you press **Mark resolved**. **Reopen** puts it back to its earlier status. If the issue could not be created, the card says so and offers **Retry creating the issue**; the handover itself is kept.

## Summarise missing notes in the progress report

The progress report (Timeline, grouped by project) has one **Summarise missing notes** button next to **Copy as text**. It covers the finished sessions (Ended or Handed over) in the report's range that have no summary; their rows read "No summary yet". Sessions still going are never summarised here.

1. Press **Summarise missing notes**. Read the one combined estimate for all the sessions. If more than 10 are missing, it takes the 10 newest and says the rest remain.
2. Press **Summarise N sessions**, or **Cancel** to run nothing.
3. Watch "Running: k of N", then "Done". The rows above then show the summaries.
4. If one fails, the page names it and keeps the others. Press **Retry failed ones** to see a new combined estimate for just those and confirm it.

When every finished session already has a summary, the button is off and says so. On another device it is off and says it works only on the PC.

## Open a session

1. Click a row. A detail window opens over the list.
2. Read the recap: the title, the last message from Claude (or the first prompt) and figures such as Started, Last updated, Messages and Cost.
3. Read "Current context" and the "Tokens per response" chart. Hover or click a bar for what filled it.
4. Open **All responses** for a per-response table.
5. Read "What filled the context" to see which tools added the most.
6. Click **Close** (the X) when done. Click **Retry** if it says it couldn't load.

## Flag a message

Open a session to see its **Messages**: your prompts, Claude's replies and tool results, 100 at a time (click **Load more** for the next ones). Each message has a flag. On a computer it shows when you point at a message or tab to it; on a touch screen it is always there. Only a browser on the PC that runs the Ledger can flag; another device sees the flags but cannot change them.

1. Press the flag on the message.
2. Read the message shown at the top, then pick a Tag and write what you noticed.
3. Choose a next step: **Copy a prompt**, **Write an issue** or **Just bookmark**.
4. Press **Copy prompt**, **Create issue** or **Save bookmark**. Nothing is saved before this click, and **Cancel** keeps nothing.

The message then shows a filled flag. If you wrote an issue, an **Issue** chip under the message opens it under Issues. If the issue could not be created, the dialog stays open with what you typed and says nothing was saved. Press a filled flag to **Show issue** or **Remove flag**; removing the flag never deletes the issue. The session header shows "N flagged messages" once any are flagged. On the Timeline, a session with any flag shows a tag "N flagged" beside its status, and an **Issue** line when its latest flag belongs to an issue.

## Tag a message to an existing issue

Instead of making a new issue, you can add a message to one that exists, as evidence.

1. Press the flag on the message, then **Tag to an existing issue instead**. Or press a filled flag and choose **Change issue** (**Tag to an issue** if it has none).
2. Search or pick an issue. Resolved issues are listed too. Each shows how many evidence items it has.
3. Edit the note on the evidence if you like. It starts as your flag note.
4. Press **Add as evidence**. The button waits, and says "Choose an issue first.", until you pick one.

A line under the messages confirms it and shows how many evidence items the issue now has. If adding fails, the message stays flagged and you can try again. **Remove from issue** in the flag's panel takes the message out of the issue and keeps the flag. If no issue matches your search, **Clear search** or **Raise a new issue**.

## Flag a checkpoint

On the Timeline, press **Show checkpoints** on a session card. Every row has a flag on its right (point at it to read "Flag this checkpoint"). Only a browser on the PC that runs the Ledger can flag; another device sees the flagged rows but cannot change them.

1. Press the flag on the row where something went wrong.
2. Write a short note if you like (one line, up to 140 characters). The note can stay empty. If it is too long the counter says how many characters to remove, and **Flag checkpoint** waits.
3. Press **Flag checkpoint**. A message confirms it for five seconds and offers **Tag to an issue**.

A flagged row shows a filled flag, "Flagged" with the time and your note. **Flagged only** in the history header keeps just those rows ("Showing 2 of 9") and **Show all** brings the rest back. **Edit note** changes the note. **Tag to an issue** adds the checkpoint as evidence to an issue that exists, as for a message (search, pick, edit the note, **Add as evidence**). The row then says "Evidence for" with the issue, **Change issue** and **Remove from issue**. If no issue exists yet, **Raise a new issue** asks only for a title and makes the checkpoint its first evidence.

**Remove flag**, or the filled flag, takes the flag off at once and a message offers **Undo**. If the checkpoint is evidence for an issue, the Ledger asks first, because removing the flag also takes it out of that issue. If saving fails, the row says nothing changed and offers **Retry**.

## Evidence on an issue

Under Issues, select an issue to see its **Evidence**: each flagged message or checkpoint with its session, its time, when you flagged it, your note and the text. **Open message** opens the session at that message. **Open checkpoint** opens the Timeline with that session's checkpoint history at the row. If the session was deleted the text stays and the button is off. An issue with no evidence says so.

## Add a note

A note is a line of your own: a **Log** (a dated entry), an **Issue** (something to fix) or a **Thought** (a loose idea). Notes are drawn with a dashed border and "Note by you", so they are never mistaken for a checkpoint the Ledger wrote. Only a browser on the PC that runs the Ledger can add or change notes; another device can read them.

1. On the Timeline, type a line in the **Quick note** field and press Enter. It saves a Thought. While you type you can pick **Log** or **Issue** instead, and press **Save**.
2. A line says "Saved as a Thought at 08:12." with **Add details** and **Undo**. **Undo** removes the note. **Add details** opens the full form on the same note, and **Cancel** there leaves the note as it was.
3. On a session card, press **Add note** to open the quick field for that session. The note then also shows in that session's checkpoint history.
4. Press **Add note** next to the quick field for the full form: the type, what you want to remember, a session, an issue to tag, a next action and a reminder (**Tomorrow**, **Next Monday** or a date).

An empty note is never saved: the message says so under the field and nothing is lost. A reminder day must be today or later. A note of type **Issue** needs a repo, because it becomes an Open issue under Issues, marked "Added by you". A message confirms each save and offers **Show in Timeline** and **Undo**.

Your notes sit in the Timeline among the sessions, in time order: a note about a running session is in Now, a newer one is in Since you left, and an older one is under its day. A note shows its text first and its next action on a tinted bar under it, so a reminder tells you what to do at a glance. Press **Edit** on a note to change it. Notes are hidden while you filter by status or show only flagged sessions. A reminder that reaches its day shows as a **Due today** card at the top of the Timeline until you press **Done**, **Snooze 1 hour** or **Snooze to tomorrow**. A note tagged to an issue shows in that issue's trace under "What happened since".

## Delete a session

Only a browser on the PC that runs the Ledger shows this control. A live session cannot be deleted.

1. Open the session.
2. Click **Delete session**.
3. Read "Delete this session transcript? This cannot be undone."
4. Click **Confirm delete**, or **Cancel** to keep it.

## Checked and unchecked

- Checked: the Status row's options and rules against `StatusFilterRow.tsx`, `sessionFilters.ts` and `timeline.py`.
- Checked: every name above against `SessionsPage.tsx`, `AllList.tsx`, `FilterMultiselect.tsx` and `SessionDialog.tsx`.
- Checked: the two sections on Claude on request against `ClaudeActions.tsx`, `SummariseMissingNotes.tsx` and their tests.
- Checked: the Flag a message and tagging sections against `MessagesSection.tsx`, `FlagIssueDialog.tsx`, `IssuePicker.tsx`, `IssueEvidenceList.tsx` and their tests.
- Unchecked: not clicked through in a running browser.
- Unchecked: that a live session shows the note "This session is still live and can't be deleted." It is in the source and not seen running.

## More detail

- [Frontend: sessions page](../../contributing/frontend/Sessions-Page.md) explains how the page is built.
- `openspec/specs/web-dashboard/spec.md` holds the requirements.
