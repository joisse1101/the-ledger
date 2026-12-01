## ADDED Requirements

### Requirement: The Live list shows only running sessions, once each
The Live sessions list SHALL show a registered session only while its process is still running, checked on every refresh, so a session that ended leaves the list within one refresh even when Claude Code left its registry file behind. When more than one registered process reports the same session ID, the list SHALL show one row for that session, taken from the most recently updated process. The list SHALL NOT show a spare worker, which is an empty process the Claude Code background service keeps ready and which holds no conversation.

#### Scenario: Session ends and leaves its file behind
- **WHEN** a session's process has stopped but its registry file still exists
- **THEN** the Live list does not show that session

#### Scenario: One conversation open in two processes
- **WHEN** two running processes report the same session ID, for example an old window still open after the conversation was resumed in a new one
- **THEN** the Live list shows one row for that session, with the status, update time and process ID of the process updated most recently

#### Scenario: Spare worker
- **WHEN** the registry holds a spare worker
- **THEN** the Live list does not show it

### Requirement: Background sessions are marked in the Live list
The Live sessions list SHALL mark a background session, one run by the Claude Code background service with no terminal window, with a small "bg" pill beside the project name, on a table row and on a card alike. A session of any other kind SHALL carry no pill. The pill SHALL carry the hover text "Background session, no window".

#### Scenario: Background session
- **WHEN** a live session's kind is background
- **THEN** its row, or its card on a narrow screen, shows a "bg" pill beside the project name

#### Scenario: Interactive session
- **WHEN** a live session's kind is interactive
- **THEN** its row shows no pill

#### Scenario: Background session ends
- **WHEN** a background session ends
- **THEN** it leaves the Live list as any other ended session does
