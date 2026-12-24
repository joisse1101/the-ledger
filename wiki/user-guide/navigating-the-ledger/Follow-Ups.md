# Guide: Follow-ups

See everything you flagged to come back to, where each piece of work went, and what to do next.
A [follow-up](../../Glossary.md#follow-up) is one such thing. A flag on a session, message, checkpoint or note makes one, and so does a handover.

| I want to | Do this |
|---|---|
| See what is still waiting | Open **Manage Sessions**, then **Follow-ups** |
| Read where one went | Select its title |
| Carry on with it | Press **Continue** and copy the prompt or the command |
| Flag something | Press **Flag** on a session or a note, or the flag on a message or checkpoint |
| Say which session did the work | Press **I continued this in…** |
| Close it | Press **Mark done** |
| Take the last action back | Press **Undo** on the message that appears |

## Flag something

**Flag** on a session or a note, and the flag on a message or a checkpoint, all open the same dialog. Only a browser on the PC that runs the Ledger shows them.

1. Read what is named at the top: the thing you flag, and its session, project and status.
2. Choose **Fix later**, **Bookmark** or **Hand over**. A note and a session that is already Handed over are not offered **Hand over**. It is off, with the reason, while the session is Working or needs an answer.
3. Write a note if you like. It can be any length.
4. For a Fix later you can tick **Also create a GitHub issue**, choose the repo and check the title and body. Anyone who can see the repo can see the issue.
5. Press the button, which names what it does. Nothing is saved before this click, and **Cancel** or Esc keeps nothing.
6. Read what was saved, then press **Close** or **View in Follow-ups**.

**Hand over** shows about how many tokens the run sends first. Claude runs only after you press **Write handover**. You can close the dialog or leave the page while it writes. From a message or a checkpoint it hands over the whole session and records that point as where you stopped. "Not written." gives the reason and offers **Try again**.

If saving fails, the dialog stays open with your choice and note and says "Not saved." If GitHub refuses, the follow-up is still saved, and **Try again** creates only the issue.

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

"Nothing matches" means other follow-ups exist, so choose another kind or status. "No follow-ups waiting" offers **Open Timeline**, where you can flag a session.

## Act on a follow-up

Point at a button, or tab to it, to read what it does. Only a browser on the PC that runs the Ledger shows these buttons; another device can read the list and the trail.

1. Press **Continue** to carry on with it. See [Continue a follow-up](#continue-a-follow-up).
2. Press **I continued this in…** to pick the live session where you did the work, then **Link session**.
3. Press **Mark done** to close it, or **Reopen** to set a Done one back to Waiting.
4. Press **Undo link** to take the continuing session off.

After each of these a message says what happened and offers **Undo**. It stays until your next action or until you choose another status or kind. If the change cannot be saved, the page says "Couldn't save the change" with the reason, and the follow-up stays as it was.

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

- Checked: the steps above against `FollowUpsView.tsx`, `FollowUpRow.tsx`, `FollowUpTrail.tsx`, `FlagDialog.tsx`, `ContinueDialog.tsx` and their tests.
- Unchecked: not clicked through in a running browser.

## More detail

- [Frontend: follow-ups page](../../contributing/frontend/Follow-Ups-Page.md) explains how the view is built.
- `openspec/specs/follow-ups/spec.md` holds the requirements.
