# follow-ups-view Specification

## Purpose

The Follow-ups view of Manage Sessions shows everything the user flagged to come back to, where each piece of work went, and what to do next.

## Requirements

### Requirement: The list filters by status and kind
The Follow-ups view SHALL list follow-ups under a Status row (Waiting, Picked up, Done, each with its count) and a Kind row (All, Fix later, Bookmark, Handover). It SHALL open on Waiting and All. The counts SHALL follow the chosen kind. The choices SHALL be kept in the URL.

#### Scenario: Opened
- **WHEN** the user opens Follow-ups
- **THEN** the Waiting follow-ups of every kind are listed, newest first

#### Scenario: Kind chosen
- **WHEN** the user chooses Handover
- **THEN** only handovers are listed and the status counts count only handovers

#### Scenario: Nothing matches
- **WHEN** a kind has nothing under the chosen status and other follow-ups exist
- **THEN** the view says "Nothing matches" and names what to change

### Requirement: A row says what it is and where it came from
Each row SHALL show the kind, status, number, age, title, project, note, and where it was flagged with a link to that session, message or checkpoint. A handover SHALL say when it was handed over. A row with a continuing session SHALL name it and say whether the Ledger or the user linked it.

#### Scenario: Flagged message
- **WHEN** a follow-up came from a message
- **THEN** its row says "flagged in a message in" with the session's title, and the link opens the session at that message

#### Scenario: Picked up by the Ledger
- **WHEN** the Ledger found the pickup of a Fix later
- **THEN** its row says "Continued in" with the session and "Linked by the Ledger"

#### Scenario: Deleted session
- **WHEN** the session it was flagged in was deleted
- **THEN** the row keeps the session's title without a link and says the session is deleted

### Requirement: A row offers the actions its status allows
A row that is not Done SHALL offer Continue, `I continued this in…` and Mark done. A Done row SHALL offer Reopen. A Picked up or Done row with a linked session SHALL offer Undo link. After an action the list SHALL say what happened and offer Undo, and focus SHALL move to that message.

#### Scenario: Mark done
- **WHEN** the user presses Mark done on a Waiting row
- **THEN** the row leaves Waiting, a line says it is under Done, and Undo puts it back

#### Scenario: Undo link
- **WHEN** the user presses Undo link on a Done handover
- **THEN** it is Waiting again and names no session

#### Scenario: Several flags on an older follow-up
- **WHEN** a follow-up came from an issue with three flags
- **THEN** its trail lists all three

### Requirement: Buttons say what they do
Every action in the Follow-ups view SHALL have a tooltip, shown on hover and keyboard focus, that says what the click does and what comes next. An action that is off SHALL show its reason as text beside it, not only in a tooltip.

#### Scenario: Keyboard focus
- **WHEN** Mark done gets keyboard focus
- **THEN** a tooltip says it moves the follow-up to Done and can be undone

#### Scenario: Off
- **WHEN** Continue cannot be used
- **THEN** the reason is readable next to the button

### Requirement: The trail shows where a follow-up went
Selecting a title SHALL open the follow-up's trail: where it was flagged or handed over, where it was continued, and when it was done, each with its time and who did it. A step that has not happened SHALL say so. The trail SHALL offer the same actions as the row, and its address SHALL open the same follow-up again.

#### Scenario: Waiting handover
- **WHEN** the trail of a Waiting handover opens
- **THEN** it shows "Handed over in" with the session, "Not continued yet" and "Not done yet"

#### Scenario: Done by a link
- **WHEN** a handover was linked by the user
- **THEN** the trail says "linked by you" and "Done" with "because it was picked up"

#### Scenario: Unknown number
- **WHEN** the address names a follow-up that does not exist
- **THEN** the view says so and links to the list

### Requirement: The trail shows the handover note
The trail of a handover SHALL offer Read handover, which shows the note, when it was written and its file name, with a way back to the trail. When the note is gone it SHALL say so.

#### Scenario: Read handover
- **WHEN** the user presses Read handover
- **THEN** the note shows with its time and file name, and nothing changes

### Requirement: An empty list says how to make a follow-up
When nothing is Waiting, the Waiting list SHALL say "No follow-ups waiting", explain that Flag on a session, message or checkpoint makes one, and offer Open Timeline.

#### Scenario: No follow-ups
- **WHEN** no follow-up is Waiting
- **THEN** the empty message and Open Timeline are shown

### Requirement: Failures are said in words
When a change cannot be saved the view SHALL say "Couldn't save the change", why, and that the follow-up is unchanged. When the list cannot be loaded it SHALL say so and what to check.

#### Scenario: Save fails
- **WHEN** Mark done fails because the server did not answer
- **THEN** the message is shown and the follow-up keeps its status

#### Scenario: Load fails
- **WHEN** the list cannot be loaded
- **THEN** "Couldn't load your follow-ups." is shown with what to check

### Requirement: One flag dialog for every source
Flag on a session, a message, a checkpoint or a note SHALL open the same dialog, which names what is flagged and its session, project and status, and offers Fix later, Bookmark and Hand over with an optional note. The save button SHALL be off, with the reason, until a choice is made, and SHALL then name what it does. Nothing SHALL be saved before it is pressed. The dialog SHALL keep the session it was opened from through every choice.

#### Scenario: Nothing chosen
- **WHEN** the dialog opens from a card's Flag
- **THEN** the save button is off and says to choose first

#### Scenario: Choice changed
- **WHEN** the user switches from Fix later to Bookmark and back
- **THEN** the dialog still names the same session and point, and keeps the note

#### Scenario: Cancel
- **WHEN** the user presses Cancel or Escape
- **THEN** nothing is saved and focus returns to the button that opened the dialog

### Requirement: Hand over is offered only where it can work
The dialog SHALL NOT offer Hand over for a note or for a session that is already Handed over. For a session that needs an answer it SHALL show Hand over as off with the reason as text. For a Working session it SHALL offer only the `/handover` command, never a separate Claude run.

#### Scenario: Note
- **WHEN** the dialog opens from a note
- **THEN** only Fix later and Bookmark are offered, and a line says a note has no work to pause

#### Scenario: Needs you
- **WHEN** the session waits for an answer
- **THEN** Hand over is off with "Answer the question first."

#### Scenario: Working session
- **WHEN** a turn is running
- **THEN** Hand over can be chosen and no estimate is offered

### Requirement: The dialog says what was saved and what comes next
After saving, the dialog SHALL say what was saved, what to do next, and offer View in Follow-ups and Close. When saving fails it SHALL stay open with the choice and the note kept, say why, and offer Try again.

#### Scenario: Saved
- **WHEN** a Fix later is saved
- **THEN** the dialog says it is Waiting, and View in Follow-ups opens it in the list

#### Scenario: Server does not answer
- **WHEN** saving fails
- **THEN** "Not saved." is shown with the reason, and Try again sends the same choice and note

### Requirement: Fix later can also create a GitHub issue
For a session, message or checkpoint, Fix later SHALL offer to also create a GitHub issue, with a repo to choose and a title and body to check first. The dialog SHALL say that anyone who can see the repo can see the issue. The result SHALL name the issue, or say why GitHub did not create it and offer Try again.

#### Scenario: Created
- **WHEN** the user presses Save and create GitHub issue
- **THEN** the follow-up is saved, the issue is created in the chosen repo, and the dialog names its number

#### Scenario: GitHub refuses
- **WHEN** the follow-up is saved but the issue is not created
- **THEN** the dialog says both, and Try again creates only the issue

### Requirement: Hand over shows an estimate before Claude runs
A handover that the Ledger writes with its own Claude run SHALL lead to the token estimate, and Claude SHALL run only after the user confirms it. While it runs the dialog SHALL say the page can be left. Afterwards it SHALL say the handover was saved, or why it was not written and offer Try again, which shows the estimate again.

#### Scenario: Confirmed
- **WHEN** the user confirms the estimate of an Ended session
- **THEN** the run starts, and a Waiting handover exists when it ends

#### Scenario: Estimate cancelled
- **WHEN** the user cancels at the estimate
- **THEN** nothing runs and nothing is saved

#### Scenario: Run fails
- **WHEN** Claude does not answer
- **THEN** "Not written" is shown with the reason and no follow-up is made

### Requirement: The Continue dialog offers two ways to carry on
Continue SHALL open a dialog that offers a new session, with a prompt to copy and the folder to start it in, or the same session, with a command to copy. It SHALL say what to do after copying and what happens to the follow-up then. Copying SHALL change nothing.

#### Scenario: New session
- **WHEN** the user copies the prompt of a handover
- **THEN** the dialog says to paste it into a new Claude Code session and that the follow-up closes by itself

#### Scenario: Fix later
- **WHEN** the user copies the prompt of a Fix later
- **THEN** the dialog says it becomes Picked up, and to press Mark done when the fix is finished

#### Scenario: Copying fails
- **WHEN** the browser refuses the clipboard
- **THEN** the dialog says so and the text can be selected by hand

### Requirement: The same session is off when it cannot be reopened
In the Continue dialog the same session SHALL be off, with the reason as text, when it was deleted or its start folder no longer exists. While it is still open in a terminal the dialog SHALL say to carry on there and offer no command.

#### Scenario: Folder gone
- **WHEN** the session's start folder was deleted
- **THEN** the same session is off with the reason, and the new session's prompt gives the note's full path

#### Scenario: Still open
- **WHEN** the session is still open
- **THEN** the dialog says "Still open in your terminal. Carry on there."

### Requirement: Notes can be flagged from their card
A note card on this PC SHALL have a Flag button that opens the flag dialog. A flagged note SHALL show its follow-up's kind and status.

#### Scenario: Flag a note
- **WHEN** a Thought is flagged as Fix later
- **THEN** a Waiting follow-up exists and the note stays in the Timeline

### Requirement: A suggestion is a question on the row and the trail
A follow-up with a suggestion SHALL show "Continued in X?" with a link to X, `Yes, link it` and `No, keep waiting`. The row SHALL link to the reason, and the trail SHALL show it in words. After a no the view SHALL say the suggestion was removed and offer Undo. The tooltip of Mark done SHALL say that it also links X.

#### Scenario: Why this match
- **WHEN** the user presses Why this match on a row
- **THEN** the trail opens and says why, with when X started and the shared file's name

#### Scenario: After a no
- **WHEN** the user presses `No, keep waiting`
- **THEN** the row says "Suggestion removed. Still Waiting." with Undo

### Requirement: The session picker links any session
`I continued this in…` SHALL open a picker with recent sessions, those of the same project first, each with its project and time, and a search by title and project over every session. Link this session SHALL stay off until one is chosen, and SHALL then say what happens to the follow-up. The session the follow-up came from SHALL be listed for a Fix later or a Bookmark, and not for a handover.

#### Scenario: Chosen for a handover
- **WHEN** a session is chosen for a handover
- **THEN** the button says that it links the session and moves the handover to Done

#### Scenario: Nothing found
- **WHEN** no session matches the search
- **THEN** the picker names the search and offers Clear search

#### Scenario: Session deleted meanwhile
- **WHEN** the chosen session no longer exists
- **THEN** the picker says nothing changed and offers the list again

### Requirement: A banner counts old handovers
The Waiting list SHALL show a banner with the number of handovers that have waited more than 7 days, and Review old handovers. It SHALL show for the kinds All and Handover only, and not when there are none.

#### Scenario: Four old handovers
- **WHEN** four handovers have waited more than 7 days
- **THEN** the banner says "4 handovers have waited more than 7 days."

#### Scenario: Exactly seven days
- **WHEN** the only handover has waited exactly 7 days
- **THEN** no banner shows

### Requirement: The checklist starts with the likely ones ticked
Review old handovers SHALL open a checklist of the old handovers with their age and their likely continuation, if any. Those with one SHALL be ticked at first, the others not. The user SHALL be able to tick any, select all, open the likely session, and say it is not the same work, which removes the match and the tick and can be undone. Opening the checklist SHALL change nothing.

#### Scenario: Opened
- **WHEN** three of four old handovers have a likely continuation
- **THEN** those three are ticked and the button reads "Mark 3 done"

#### Scenario: Not the same work
- **WHEN** the user presses Not the same work on one
- **THEN** it is unticked, says the match was removed, and offers Undo

#### Scenario: Nothing ticked
- **WHEN** no handover is ticked
- **THEN** the button is off with "Tick at least one."

### Requirement: The checklist says what it did and can undo it
After marking done, the checklist SHALL say how many were closed and linked, that nothing was deleted, and which stayed Waiting, and offer Undo and Back to Follow-ups. After Undo it SHALL name those that are Waiting again. When the change fails it SHALL say so and keep the ticks.

#### Scenario: Result
- **WHEN** three handovers were marked done
- **THEN** the result says "3 handovers marked done" and names the one that is still Waiting

#### Scenario: Undo
- **WHEN** the user presses Undo
- **THEN** the three are named as Waiting again

#### Scenario: One was picked up meanwhile
- **WHEN** a ticked handover is no longer Waiting
- **THEN** the checklist says which, changes nothing, and lists the current handovers

### Requirement: Follow-ups works on a phone
On a narrow screen the Follow-ups view SHALL show the list, trail, Continue dialog, session picker and checklist in one column, with the same content, states and actions as on a wide screen. The view switch SHALL NOT show there. Nothing SHALL need sideways scrolling at 320 px, and every control SHALL be easy to hit by touch.

#### Scenario: List on a phone
- **WHEN** Follow-ups is opened at 390 px wide on the PC the Ledger runs on
- **THEN** the list shows in one column with every action

#### Scenario: Smallest phone
- **WHEN** a trail with a long title is opened at 320 px wide
- **THEN** the title wraps and the page has no sideways scrolling

#### Scenario: Link to a session
- **WHEN** a trail is shown on a narrow screen
- **THEN** its session names are text, with "Open this on a wider screen to see the session."

### Requirement: Live links to Follow-ups on a phone
On a narrow screen the Live page SHALL show a Follow-ups row with the number that are Waiting, which opens the Follow-ups view.

#### Scenario: Seven waiting
- **WHEN** seven follow-ups are Waiting and Live is opened on a phone
- **THEN** the row says "7 waiting" and opens the list

#### Scenario: None waiting
- **WHEN** no follow-up is Waiting
- **THEN** the row shows and says so

### Requirement: Follow-ups is read only on another device
On a device other than the PC the Ledger runs on, the Follow-ups view SHALL say at the top that it is read only and where to act. Continue, `I continued this in…`, Mark done and Reopen SHALL be off on the list with "Only on the PC the Ledger runs on." as text, and the trail SHALL show one line that says so in place of its actions. Suggestions, the banner and the checklist SHALL NOT show there.

#### Scenario: Phone in Remote mode
- **WHEN** a signed-in phone opens Follow-ups
- **THEN** the list can be read and filtered, and each action is off with the reason

#### Scenario: Trail on another device
- **WHEN** that phone opens a trail
- **THEN** it shows no action except Read handover, and says that only the PC can act on it

#### Scenario: Request sent anyway
- **WHEN** that phone sends a change directly
- **THEN** the server refuses it with 403 and nothing changes

#### Scenario: Narrow window on the PC
- **WHEN** the PC's own browser is narrowed to 390 px
- **THEN** the actions stay on

### Requirement: The trail and the note can be read on another device
On another device a title SHALL open its trail, and a handover's trail SHALL offer Read handover, which shows the note with its time and file name, and a way back.

#### Scenario: Read the note
- **WHEN** a phone opens a handover's trail and presses Read handover
- **THEN** the note shows, and nothing changes

### Requirement: The flag dialog offers /handover for an open session
For Hand over on a session that is open in a terminal, the dialog SHALL offer Copy /handover, with the user's note filled in after the command, and SHALL say that no separate Claude run is needed and to paste it into that session. For a Working session it SHALL say that the command runs after the turn. When the command is not installed, the dialog SHALL say so and offer the estimate instead where the session's status allows it.

#### Scenario: Your turn
- **WHEN** the user chooses Hand over on an open session and types a note
- **THEN** the dialog shows `/handover` with the note, and Copy /handover copies it

#### Scenario: Working
- **WHEN** the session is Working
- **THEN** Hand over can be chosen, and the dialog says the command runs after this turn

#### Scenario: Ended
- **WHEN** the session has Ended
- **THEN** the dialog offers the estimate, not the command

#### Scenario: Not installed
- **WHEN** the command is not installed and the session is Working
- **THEN** the dialog says how to install it, and nothing can be copied

### Requirement: Copying the command saves nothing
Copying the command SHALL make no follow-up. The dialog SHALL say that the follow-up appears after the command has run.

#### Scenario: Copied
- **WHEN** the user presses Copy /handover
- **THEN** "Command copied" shows with the next step, and Follow-ups is unchanged

### Requirement: The empty list names the command
When the command is installed, the empty Follow-ups list SHALL also say that `/handover` can be typed in an open session.

#### Scenario: Installed
- **WHEN** no follow-up is Waiting and the command is installed
- **THEN** the empty list names `/handover`
