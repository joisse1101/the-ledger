# Guide: Follow-ups

See everything you flagged to come back to, where each piece of work went, and what to do next.
A [follow-up](../../Glossary.md#follow-up) is one such thing. A flag on a session, message, checkpoint or note makes one, and so does a handover.

| I want to | Do this |
|---|---|
| See what is still waiting | Open **Manage Sessions**, then **Follow-ups** |
| Read where one went | Select its title |
| Carry on with it | Press **Continue** and paste into Claude Code |
| Say which session did the work | Press **I continued this in…** |
| Close it | Press **Mark done** |
| Take the last action back | Press **Undo** on the message that appears |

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

1. Press **Continue**. For a handover it copies the resume prompt, and for the others it copies the title and number, with the note under them. The Ledger reads the number in the new session's first prompt. Nothing changes until you paste it in a session. When it is off, the reason is written beside it.
2. Press **I continued this in…** to pick the live session where you did the work, then **Link session**.
3. Press **Mark done** to close it, or **Reopen** to set a Done one back to Waiting.
4. Press **Undo link** to take the continuing session off.

After each of these a message says what happened and offers **Undo**. It stays until your next action or until you choose another status or kind. If the change cannot be saved, the page says "Couldn't save the change" with the reason, and the follow-up stays as it was.

## Read the trail

1. Select a follow-up's title.
2. Read its steps: where it was flagged or handed over, where it was continued, and when it was done, each with the time and who did it. A step that has not happened reads "Not continued yet" or "Not done yet".
3. Read the notes and the GitHub issue link under the title, when it has them. An older follow-up made from several flags lists each one with its own note.
4. For a handover, press **Read handover** to see the note, when it was written and its file name. Press **Back to the trail** to return. A note goes away with its deleted session, and the trail says so.
5. Select **Back to Follow-ups** to return to the list with the same status and kind.

The address of a trail can be saved or shared, and it opens the same follow-up again. An older link to the Issues view opens Follow-ups.

## Checked and unchecked

- Checked: the steps above against `FollowUpsView.tsx`, `FollowUpRow.tsx`, `FollowUpTrail.tsx` and their tests.
- Unchecked: not clicked through in a running browser.

## More detail

- [Frontend: follow-ups page](../../contributing/frontend/Follow-Ups-Page.md) explains how the view is built.
- `openspec/specs/follow-ups/spec.md` holds the requirements.
