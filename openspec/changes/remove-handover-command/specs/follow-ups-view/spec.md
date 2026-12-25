# Spec Delta

## MODIFIED Requirements

### Requirement: Hand over is offered only where it can work
The dialog SHALL NOT offer Hand over for a note or for a session that is already Handed over. For a session that needs an answer, or whose turn is running, it SHALL show Hand over as off with the reason as text. For a session in Your turn and for an Ended one, Hand over SHALL lead to the token estimate.

#### Scenario: Note
- **WHEN** the dialog opens from a note
- **THEN** only Fix later and Bookmark are offered, and a line says a note has no work to pause

#### Scenario: Needs you
- **WHEN** the session waits for an answer
- **THEN** Hand over is off with "Answer the question first."

#### Scenario: Working session
- **WHEN** the session is Working or Working in background
- **THEN** Hand over is off with "A turn is running. Wait until it ends."

#### Scenario: Your turn
- **WHEN** the user chooses Hand over on a session in Your turn
- **THEN** the button is "Review estimate…" and nothing else is offered to copy or install

## REMOVED Requirements

### Requirement: The flag dialog offers /handover for an open session
**Reason**: The command moved to the toolkit, so the Ledger no longer knows whether it is installed.
**Migration**: Type the toolkit's `/jois-session-handover` in the session, or use Hand over once the turn has ended.

### Requirement: Copying the command saves nothing
**Reason**: The dialog no longer copies a command.
**Migration**: None needed.

### Requirement: The empty list names the command
**Reason**: The command moved to the toolkit, so the Ledger no longer names it.
**Migration**: None needed.
