# Spec Delta

## ADDED Requirements

### Requirement: A session run by two processes stays linked to its portal terminal
When a session runs both in a portal terminal and in another process, its single Live row SHALL be linked to the portal terminal, so its control view offers to open that terminal.

#### Scenario: Continued in the portal while still running in the user's terminal
- **WHEN** a session runs in the user's own terminal and a portal session continues or resumes it
- **THEN** the Live list shows one row for it, and its control view offers the open-terminal button for the portal session

### Requirement: Continuing in a folder with a running session needs confirmation
When the user starts in Continue mode in a folder where a live session is already running, the app SHALL warn that the continued session may be the running one, and that both processes would then write to it. It SHALL start the portal session only after the user confirms. Continue in a folder with no live session SHALL start without a warning.

#### Scenario: Warn when a session runs in the folder
- **WHEN** a live session runs in the chosen folder and the user starts in Continue mode
- **THEN** the app warns that both processes could write to the same session, and starts only after the user confirms

#### Scenario: Cancel the warning
- **WHEN** the user cancels the Continue warning
- **THEN** nothing starts

#### Scenario: No warning without a running session
- **WHEN** no live session runs in the chosen folder and the user starts in Continue mode
- **THEN** the portal session starts at once

#### Scenario: Other modes are not affected
- **WHEN** a live session runs in the chosen folder and the user starts in New or Resume mode
- **THEN** no Continue warning is shown
