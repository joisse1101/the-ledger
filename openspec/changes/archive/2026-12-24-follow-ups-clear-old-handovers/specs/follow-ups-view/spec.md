# Spec Delta

## ADDED Requirements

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
