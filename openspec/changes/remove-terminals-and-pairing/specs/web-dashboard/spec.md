# Spec Delta

## ADDED Requirements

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

### Requirement: Copy resume command feedback has no toast
After a successful copy the button SHALL read "Copied" with a check icon for about two seconds and then return to its label. An inline status line under it SHALL read "Resume command copied. Paste it in a terminal." and SHALL be announced as a status message. The line SHALL keep its space when empty, and no toast SHALL appear.

#### Scenario: Copied state
- **WHEN** the user presses Copy resume command
- **THEN** the button shows "Copied" with a check icon, the status line shows the message, and no toast appears

#### Scenario: State reverts
- **WHEN** about two seconds pass after a copy
- **THEN** the button returns to "Copy resume command" and the status line is empty but still occupies its space

### Requirement: Copy resume command is disabled when the folder is gone
When the folder the session was started in no longer exists, the Copy resume command button SHALL be disabled and the text "Folder no longer exists" SHALL be shown beside it. Nothing SHALL be copied. The server SHALL report whether the folder exists with each session it lists.

#### Scenario: Folder deleted
- **WHEN** the folder a session was started in has been deleted
- **THEN** the button is disabled and "Folder no longer exists" is shown

#### Scenario: Subfolder after a cd
- **WHEN** a session was started in a folder and later ran `cd` into a subfolder
- **THEN** the copied command uses the folder it was started in

### Requirement: The app has no Terminals section
The app SHALL NOT offer a Terminals page, a device pairing page, a Terminals navigation item or an Open in terminal action. An address under `/terminals` SHALL redirect to the Live page, as any unknown address does.

#### Scenario: Old address
- **WHEN** the user opens `/terminals` or `/terminals/devices`
- **THEN** the app shows the Live page

#### Scenario: Navigation
- **WHEN** the navigation is drawn on any device and width
- **THEN** it has no Terminals item

## REMOVED Requirements

### Requirement: Open in terminal on Timeline cards
**Reason**: Open in terminal needs the focus-terminal action, which is removed.
**Migration**: Copy resume command on the same card.

## MODIFIED Requirements

### Requirement: Failed handover and Resume from handover on the Timeline
A Timeline card whose handover could not be written SHALL show a "Handover failed" chip beside Your turn, the reason and a Retry button, and SHALL keep its status.

#### Scenario: Retry
- **WHEN** the user presses Retry
- **THEN** the handover is requested again and the card updates

#### Scenario: Remote device
- **WHEN** the page is open on another device
- **THEN** Retry is not shown
