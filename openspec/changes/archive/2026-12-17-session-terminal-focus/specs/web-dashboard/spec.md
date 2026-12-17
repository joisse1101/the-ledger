## ADDED Requirements

### Requirement: Open in terminal on Timeline cards
The Timeline card of a session that is not Completed SHALL show an Open in terminal button when the page is served to the PC itself, and none for a remote device. Pressing it SHALL ask the API to bring the session's VS Code window to the front. When the API cannot, the Resume dialog SHALL open for that session.

#### Scenario: Window focused
- **WHEN** the user presses Open in terminal and the API answers 200
- **THEN** no dialog opens

#### Scenario: Terminal not found
- **WHEN** the API answers 409
- **THEN** the Resume dialog opens for the session

#### Scenario: Remote device or completed card
- **WHEN** the page is open on a remote device, or the card is Completed
- **THEN** the card has no Open in terminal button
