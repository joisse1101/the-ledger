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

## Act on a session

Each row has a **…** button that lists what you can do with the session. Each Timeline card shows its main button (**Continue** on a handed-over session, **Hand over…** on any other), **Open session** and a flag, and keeps the rest behind **…**. Opening the menu changes nothing. Use the arrow keys, Enter and Escape if you prefer the keyboard.

An item that is off says why, for example "A turn is running. Wait until it ends." or "Answer the question first." A browser on another device only reads.

## Copy the command to resume a session

1. Open the **…** menu and choose **Copy resume command**. The menu stays open and shows that it copied.
2. Open a terminal and paste. Two lines go in: `cd` into the folder the session was started in, then `claude --resume` with the session ID.
3. Run them to carry on with that session in Claude Code.
4. Read "No resume command while this session is working." or "Folder no longer exists." as the reason the item is off.

An opened session has the same command as a button.

A handed-over session also has **Continue** on the PC that runs the Ledger, which offers a prompt for a new session or the command for the same one. See [Continue a follow-up](Follow-Ups.md#continue-a-follow-up).

## See where the work went

- **Waiting in Follow-ups**: the session was handed over and nobody has picked it up.
- **Continued in** and a session name: another session carried on from its handover.
- **Continues** and a session name: this session carries on from that one.

Each one links to the follow-up's trail. They show on rows, Timeline cards, the opened session and the progress report.

## Summarise on request and hand over

The Ledger never calls Claude on its own: no timer starts a summary or a handover. Each one starts only when you press a button and confirm, on the PC that runs the Ledger.

To summarise, open the **…** menu on a Timeline card and choose **Summarise**.

1. Read the confirmation. It names the model, about how many tokens it sends and the most it replies with, and warns that this counts against your Claude plan. "About" means characters divided by 4, worked out without calling Claude.
2. Press **Summarise**, or **Cancel** to run nothing.
3. Read the card. It shows that the run is going, and you can leave the page. It then shows the result, or a failure with **Retry**.

To hand over, press **Hand over…**. It opens the [flag dialog](Follow-Ups.md#flag-something) with Hand over chosen. A session that is still open can write its own note with [`/handover`](Follow-Ups.md#hand-over-with-handover). If a handover could not be written, the card says why and offers **Try again**, which opens the dialog with your note filled in. After the Ledger restarts, the note is empty and the whole session is chosen.

## Follow-ups

A follow-up is one thing you flagged to come back to. See them under **Manage Sessions**, then **Follow-ups**, where the number on the tab counts the Waiting ones. [Guide: follow-ups](Follow-Ups.md) says how to read the list and the trail and how to act on them.

## What a handover creates

When a handover is written, the Ledger also makes a Handover follow-up named after the session. It costs no extra Claude call. It starts as **Waiting** and becomes **Done** when the Ledger sees the work carried on, either in the same session (it took new messages) or in a new session whose first prompt carries the handover's file name or the follow-up's number. Press **Continue** on a handed-over card, in a row's **…** menu, or on the follow-up, and paste the prompt into a new Claude Code session to start that session from the handover. The Ledger looks every few seconds while it runs, even with no page open. More work in the same session is seen after its next rescan (up to ten minutes, or at once with **Refresh data**). If the Ledger does not notice, press **I continued this in…** (on the follow-up, or in the session's menu) and pick the session.

Its [trail](Follow-Ups.md#read-the-trail) shows when it was handed over, where it was continued and when it was done, and reads the note. If the follow-up could not be created, the card says so and offers **Retry creating the follow-up**; the handover itself is kept.

## Summarise missing notes in the progress report

The progress report (Timeline, grouped by project) has one **Summarise missing notes** button next to **Copy as text**. It covers the finished sessions (Ended or Handed over) in the report's range that have no summary; their rows read "No summary yet". **Copy as text** is off, with the reason, when nothing is finished in the range. Sessions still going are never summarised here.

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

## Flag a session

Press **Flag** at the top of an opened session, the flag on its Timeline card, or **Flag** in a row's menu, to open the [flag dialog](Follow-Ups.md#flag-something). A session can be flagged more than once.

## Flag a message

Open a session to see its **Messages**: your prompts, Claude's replies and tool results, 100 at a time (click **Load more** for the next ones). Each message has a flag. On a computer it shows when you point at a message or tab to it; on a touch screen it is always there. Only a browser on the PC that runs the Ledger can flag; another device sees the flags but cannot change them.

1. Press the flag on the message.
2. Choose **Fix later**, **Bookmark** or **Hand over** and finish in the [flag dialog](Follow-Ups.md#flag-something).

The message then shows a filled flag and a chip such as "Bookmark · Waiting". Press a filled flag to **View in Follow-ups**, which opens the follow-up's trail, or **Mark done**; after **Mark done** you can **Undo**. A flag cannot be removed. The session header shows "N flagged messages" once any are flagged. A session with any flag shows "N flagged" beside its status on its row, card and report line.

## Flag a checkpoint

On the Timeline, press **Show checkpoints** on a session card. Every row has a flag on its right. Only a browser on the PC that runs the Ledger can flag; another device sees the flagged rows but cannot change them.

1. Press the flag on the row where something went wrong.
2. Choose **Fix later**, **Bookmark** or **Hand over** and finish in the [flag dialog](Follow-Ups.md#flag-something).

A flagged row shows a filled flag, "Flagged" with the time and your note, and the follow-up's kind and status with **View in Follow-ups**. A history with flagged rows opens at the first one. **Flagged only** in the history header keeps just those rows ("Showing 2 of 9") and **Show all** brings the rest back. **Edit note** changes the note. Press the filled flag to open a small panel with **Mark done**; after it you can **Undo**, and the row stays flagged. If saving a change fails, the row says nothing changed and offers **Retry**.

## Add a note

A note is a line of your own: a **Log** (a dated entry) or a **Thought** (a loose idea). Notes are drawn with a dashed border and "Note by you", so they are never mistaken for a checkpoint the Ledger wrote. Only a browser on the PC that runs the Ledger can add or change notes; another device can read them.

1. On the Timeline, type a line in the **Quick note** field and press Enter. It saves a Thought. While you type you can pick **Log** instead, and press **Save**.
2. A line says "Saved as a Thought at 08:12." with **Add details** and **Undo**. **Undo** removes the note. **Add details** opens the full form on the same note, and **Cancel** there leaves the note as it was.
3. On a session card, choose **Add note** in the **…** menu to open the quick field for that session. The note then also shows in that session's checkpoint history.
4. Press **Add note** next to the quick field for the full form: the type, what you want to remember, a session, a next action and a reminder (**Tomorrow**, **Next Monday** or a date).

An empty note is never saved: the message says so under the field and nothing is lost. A reminder day must be today or later. A message confirms each save and offers **Show in Timeline** and **Undo**.

Your notes sit in the Timeline among the sessions, in time order: a note about a running session is in Now, a newer one is in Since you left, and an older one is under its day. A note shows its text first and its next action on a tinted bar under it, so a reminder tells you what to do at a glance. Press **Edit** on a note to change it, or **Flag** to make it a Fix later or a Bookmark; a flagged note shows its kind and status, which open the follow-up. Notes are hidden while you filter by status or show only flagged sessions. A reminder that reaches its day shows as a **Due today** card at the top of the Timeline until you press **Done**, **Snooze 1 hour** or **Snooze to tomorrow**. A note tagged to an issue before follow-ups shows on that follow-up's trail.

## Delete a session

Only a browser on the PC that runs the Ledger shows this control. A live session cannot be deleted.

1. Open the session.
2. Click **Delete session**.
3. Read "Delete this session transcript? This cannot be undone."
4. Click **Confirm delete**, or **Cancel** to keep it.

## Checked and unchecked

- Checked: the Status row's options and rules against `StatusFilterRow.tsx`, `sessionFilters.ts` and `timeline.py`.
- Checked: every name above against `SessionsPage.tsx`, `AllList.tsx`, `FilterMultiselect.tsx` and `SessionDialog.tsx`.
- Checked: the two sections on Claude on request against `ClaudeActions.tsx`, `TimelineCard.tsx`, `SummariseMissingNotes.tsx` and their tests.
- Checked: the follow-up and flag sections against `MessagesSection.tsx`, `CheckpointHistory.tsx`, `NoteCard.tsx`, `FlagDialog.tsx`, `ContinueDialog.tsx`, `FollowUpLine.tsx`, `FlagPanel.tsx` and their tests.
- Unchecked: not clicked through in a running browser.
- Unchecked: that a live session shows the note "This session is still live and can't be deleted." It is in the source and not seen running.

## More detail

- [Frontend: sessions page](../../contributing/frontend/Sessions-Page.md) explains how the page is built.
- `openspec/specs/web-dashboard/spec.md` holds the requirements.
