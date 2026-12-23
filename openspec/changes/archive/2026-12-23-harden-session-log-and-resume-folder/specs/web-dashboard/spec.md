# Spec Delta

## MODIFIED Requirements

### Requirement: Copy resume command on session cards and rows
Every Timeline card, All sessions row and session card of a session that is not Working and not Working in background SHALL offer a Copy resume command button. Pressing it SHALL copy two lines to the clipboard: `cd "<folder>"`, where the folder is the one the session was started in, then `claude --resume <session id>`. The button SHALL be hidden on a Working or Working in background session.

#### Scenario: Copy the command
- **WHEN** the user presses Copy resume command on an Ended session started in the folder `C:\Users\<you>\Repos\the-ledger`
- **THEN** the clipboard holds `cd "C:\Users\<you>\Repos\the-ledger"` on the first line and `claude --resume <session id>` on the second

#### Scenario: Working session
- **WHEN** a session is Working or Working in background
- **THEN** its card, row and session card show no Copy resume command button

#### Scenario: Other statuses
- **WHEN** a session is Needs you, Your turn, Handed over or Ended
- **THEN** the button is shown

#### Scenario: Session left its start folder
- **WHEN** a session later changed to a folder outside the one it was started in
- **THEN** the button is enabled and the copied command uses the start folder

#### Scenario: Handover issue view
- **WHEN** the user presses Copy resume command on a handover issue's view and the carrying session changed directory
- **THEN** the copied command uses the folder that session was started in
