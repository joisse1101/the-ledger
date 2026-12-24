# Spec Delta

## ADDED Requirements

### Requirement: Undo link can be taken back
Right after the user undoes a link or a pickup, the Ledger SHALL let them put it back. The same steps SHALL count again, with who made them and when, and the follow-up SHALL have the status it had before. Once any other step was recorded or undone on that follow-up, putting it back SHALL be refused as a conflict.

#### Scenario: Put back a pickup
- **WHEN** a pickup found by the Ledger is undone and then put back
- **THEN** the handover is Done, names the same session and still says the Ledger found it

#### Scenario: Something else happened since
- **WHEN** another session was linked after the undo and the first link is put back
- **THEN** the request is refused and nothing changes

## MODIFIED Requirements

### Requirement: Undo restores what was there before
The user SHALL be able to undo a link, a pickup, Mark done or Reopen. Undo SHALL take back everything that one action recorded, and the follow-up SHALL return to the status its other steps give. Undoing a link SHALL also take back a later Mark done. An action that was already undone, or that came before a reopen that still counts, SHALL be refused as a conflict.

#### Scenario: Undo a link
- **WHEN** a hand link on a handover is undone
- **THEN** the handover is Waiting and names no continuing session

#### Scenario: Undo Mark done on a Picked up follow-up
- **WHEN** Mark done is undone on a Fix later that was Picked up
- **THEN** it is Picked up again with the same linked session

#### Scenario: Undo a link after Mark done
- **WHEN** a Fix later was linked, then marked done, and the link is undone
- **THEN** it is Waiting with no linked session

#### Scenario: Undo a reopen
- **WHEN** a Done handover that a session continued is reopened and the reopen is undone
- **THEN** it is Done again and names the same session

#### Scenario: Undo twice
- **WHEN** the same action is undone a second time
- **THEN** the request is refused and nothing changes
