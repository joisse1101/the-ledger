# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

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
