# Spec Delta

## ADDED Requirements

### Requirement: Checkpoint rows can be flagged and filtered
Every row of a card's checkpoint history SHALL have a flag button that opens the flag dialog. A flagged row SHALL show a filled flag, "Flagged" with the time, its note, its follow-up's kind and status, and Edit note. A Flagged only toggle SHALL keep only flagged rows and say how many are shown. A card with flagged checkpoints SHALL open its history at the first flagged row.

#### Scenario: Flag a row
- **WHEN** the user presses the flag of a checkpoint
- **THEN** the flag dialog opens and names that checkpoint and its time

#### Scenario: Flagged only
- **WHEN** Flagged only is on and 2 of 9 rows are flagged
- **THEN** two rows show and the header says "Showing 2 of 9."

#### Scenario: Edit note
- **WHEN** the user changes the note of a flagged row and saves
- **THEN** the row and its follow-up show the new note

## REMOVED Requirements

### Requirement: Flag an issue from a Timeline card
**Reason**: One flag dialog serves every source.
**Migration**: See "One flag dialog for every source" in follow-ups-view.

### Requirement: Flag a message dialog
**Reason**: One flag dialog serves every source.
**Migration**: See "One flag dialog for every source" in follow-ups-view.

### Requirement: Checkpoint history flags
**Reason**: The box under a row is replaced by the flag dialog.
**Migration**: See "Checkpoint rows can be flagged and filtered".

### Requirement: Copy resume prompt
**Reason**: Continue offers the prompt and the command in one place.
**Migration**: Press Continue on the follow-up, the card or the row.
