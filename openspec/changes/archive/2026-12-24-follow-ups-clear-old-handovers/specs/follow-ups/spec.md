# Spec Delta

## ADDED Requirements

### Requirement: Several handovers can be marked done in one action
The Ledger SHALL mark a chosen set of Waiting handovers done in one action, from this PC only, and link each to the session the user confirmed for it, if any. Either all of them SHALL change or none. No session, handover or note SHALL be deleted.

#### Scenario: Three chosen
- **WHEN** three handovers are sent, two of them with a session
- **THEN** all three are Done and the two name their sessions

#### Scenario: One is no longer Waiting
- **WHEN** one of the chosen handovers was picked up meanwhile
- **THEN** the request is refused as a conflict that names it, and none changes

### Requirement: One undo restores exactly that set
Undo of such an action SHALL put back every handover it closed that is still as the action left it, with its links removed, and SHALL touch no other follow-up.

#### Scenario: Undo
- **WHEN** the action that closed three handovers is undone
- **THEN** exactly those three are Waiting, and each has its suggestion again

#### Scenario: One was reopened meanwhile
- **WHEN** the user reopened one of the three before the undo
- **THEN** the other two are Waiting and the reopened one is unchanged
