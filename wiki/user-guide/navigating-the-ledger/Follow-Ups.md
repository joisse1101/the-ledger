# Guide: Follow-ups

See everything you flagged to come back to, where each piece of work went, and what to do next.
A [follow-up](../../Glossary.md#follow-up) is one such thing. A flag on a session, message, checkpoint or note makes one, and so does a handover.

| I want to | Do this |
|---|---|
| See what is still waiting | Open **Manage Sessions**, then **Follow-ups** |
| Read where one went | Select its title |
| Carry on with it | Press **Continue** and copy the prompt or the command |
| Flag something | Press **Flag** on a session or a note, or the flag on a message or checkpoint |
| Hand over a session that is still open | [Type `/handover` in it](#hand-over-with-handover) |
| Say which session did the work | Press **I continued this in…** |
| Close it | Press **Mark done** |
| Close many old handovers | Press **Review old handovers** |
| Take the last action back | Press **Undo** on the message that appears |

## On a phone

In a narrow window, open Follow-ups from the **Follow-ups** row on the [Live sessions](Live-Sessions.md#open-follow-ups-from-a-phone) page. It shows without the view switch. Session names are plain text there: open the Ledger on a wider screen to see a session. The dialogs fill the screen, with a close button at the top. A device other than the PC that runs the Ledger can only read it: see [On another device](#on-another-device).

## On another device

A phone, tablet or second PC that opens the Ledger through [Remote access](Remote-Access.md) can read your follow-ups and change nothing. The width of the window makes no difference: the PC's own browser keeps every button when you narrow it.

1. Read the line at the top: "Read only on this device. You can look here. To act, open the Ledger on the PC it runs on."
2. Choose a **Status** and a **Kind**, and select a title to read its trail.
3. For a handover, press **Read handover** to read the note, when it was written and its file name, then **Back to the trail**.
4. In the list, **Continue**, **I continued this in…**, **Mark done** and **Reopen** are shown but off, with "Only on the PC the Ledger runs on." above them. A trail shows no action buttons, only a line that says only the PC can act on it.

There is no **Undo link**, suggestion, count of old handovers or checklist there.

## Flag something

**Flag** on a session or a note, and the flag on a message or a checkpoint, all open the same dialog. Only a browser on the PC that runs the Ledger shows them.

1. Read what is named at the top: the thing you flag, and its session, project and status.
2. Choose **Fix later**, **Bookmark** or **Hand over**. A note and a session that is already Handed over are not offered **Hand over**. It is off, with the reason, while the session needs an answer. A session that is Working can be handed over only with [`/handover`](#hand-over-with-handover).
3. Write a note if you like. It can be any length.
4. For a Fix later you can tick **Also create a GitHub issue**, choose the repo and check the title and body. Anyone who can see the repo can see the issue.
5. Press the button, which names what it does. Nothing is saved before this click, and **Cancel** or Esc keeps nothing.
6. Read what was saved, then press **Close** or **View in Follow-ups**.

For a session that has Ended, **Hand over** shows about how many tokens the run sends first. Claude runs only after you press **Write handover**. You can close the dialog or leave the page while it writes. From a message or a checkpoint it hands over the whole session and records that point as where you stopped. "Not written." gives the reason and offers **Try again**.

If saving fails, the dialog stays open with your choice and note and says "Not saved." If GitHub refuses, the follow-up is still saved, and **Try again** creates only the issue.

## Hand over with /handover

`/handover` is an optional command for Claude Code. It makes a session that is still open write its own handover note and save it to Follow-ups, so no separate Claude run is needed. It runs only when you type it: Claude never runs it by itself.

### Before you begin

1. Run `.\Install-Ledger.ps1` and tick the **/handover command**. See [Install the optional extras](../Getting-Started.md#install-the-optional-extras-once). A `handover` skill of your own is left as it is.
2. Connect Claude Code to the Ledger's [MCP server](../additional-services/MCP-Server.md), which saves the note.

### Run it

1. In the session, type `/handover`, with a note after it if you like: `/handover Check the week numbers around New Year`.
2. If the session is Working, type it anyway. It runs after the turn.
3. Read the reply. It names the follow-up's number and title. You can then close the session, and press **Continue** in Follow-ups to carry on.

You can also copy the command from the Ledger. Press **Hand over…** on a session that is open in a terminal, write your note, and press **Copy /handover**. Then paste it into that session and press Enter. Copying saves nothing: the follow-up appears after the command has run. The command carries only your note, so a message or checkpoint you started from is not noted as where you stopped. A Your turn session also offers **Review estimate…**, for a separate Claude run that does record that point. An Ended session offers only the run. When the command is not installed, the dialog says how to install it.

When no follow-up is Waiting and the command is installed, the empty list names it too. Another device never shows it.

### If the reply says it was not added

The note is already kept in the file that the reply names. Do what the reply says, then type `/handover` again: it saves that file and writes no second one, unless the work moved on.

| The reply says | What to do |
|---|---|
| The Ledger is not running | Run `Start-Ledger.ps1` from its folder |
| This session is not connected to the Ledger's MCP server | Follow [MCP server](../additional-services/MCP-Server.md), then reconnect with `/mcp` |
| Another reason | Do what that reason asks |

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

| The dialog says | It means |
|---|---|
| Off: the original session was deleted | Only a new session is possible |
| Off: the folder it started in no longer exists | Only a new session is possible, and its prompt gives the note's full path |
| Still open in your terminal | Carry on in that terminal |
| The browser refused the clipboard | Select the text and copy it by hand |

## Read the trail

1. Select a follow-up's title.
2. Read its steps: where it was flagged or handed over, where it was continued, and when it was done, each with the time and who did it. A step that has not happened reads "Not continued yet" or "Not done yet".
3. Read the notes and the GitHub issue link under the title, when it has them. An older follow-up made from several flags lists each one with its own note.
4. For a handover, press **Read handover** to see the note, when it was written and its file name. Press **Back to the trail** to return. A note goes away with its deleted session, and the trail says so.
5. Select **Back to Follow-ups** to return to the list with the same status and kind.

The address of a trail can be saved or shared, and it opens the same follow-up again. An older link to the Issues view opens Follow-ups.

## Checked and unchecked

- Checked: the steps above against `FollowUpsView.tsx`, `FollowUpRow.tsx`, `FollowUpTrail.tsx`, `FlagDialog.tsx`, `ContinueDialog.tsx`, `FollowUpSuggestion.tsx`, `SessionPickerDialog.tsx`, `OldHandoversBanner.tsx`, `ClearHandoversDialog.tsx`, `HandoverCommand.tsx` and their tests, and the `/handover` replies against `hooks/ledgerSkills/handover/SKILL.md`.
- Unchecked: not clicked through in a running browser, and `/handover` was not run in a Claude Code session.

## More detail

- [Frontend: follow-ups page](../../contributing/frontend/Follow-Ups-Page.md) explains how the view is built.
- `openspec/specs/follow-ups/spec.md` holds the requirements.
