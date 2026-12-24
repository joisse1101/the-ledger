# Spec Delta

## ADDED Requirements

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
The dialog SHALL NOT offer Hand over for a note or for a session that is already Handed over. For a session that is Working or needs an answer it SHALL show Hand over as off with the reason as text.

#### Scenario: Note
- **WHEN** the dialog opens from a note
- **THEN** only Fix later and Bookmark are offered, and a line says a note has no work to pause

#### Scenario: Needs you
- **WHEN** the session waits for an answer
- **THEN** Hand over is off with "Answer the question first."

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
Hand over SHALL lead to the token estimate, and Claude SHALL run only after the user confirms it. While it runs the dialog SHALL say the page can be left. Afterwards it SHALL say the handover was saved, or why it was not written and offer Try again, which shows the estimate again.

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
