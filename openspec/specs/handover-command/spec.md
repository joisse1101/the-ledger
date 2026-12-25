# handover-command Specification

## Purpose

`/handover` lets an open Claude Code session write its own handover note and save it to the Ledger, without a second Claude run.

## Requirements

### Requirement: The session writes its own handover
Typing `/handover`, with an optional note, in a Claude Code session SHALL make that session write a handover file in its project's memory folder, with the goal, what is done, open decisions, the next step and the files touched, and the user's note. It SHALL then save it to the Ledger as a Waiting Handover follow-up. Claude SHALL NOT run the command by itself.

#### Scenario: With a note
- **WHEN** the user types `/handover Check the week numbers around New Year`
- **THEN** the file holds the handover and that note, and a Waiting follow-up shows the note

#### Scenario: Typed during a turn
- **WHEN** the command is typed while the session is working
- **THEN** it runs after that turn

#### Scenario: Not asked for
- **WHEN** the user only says that they will stop for today
- **THEN** no handover is written by the command

### Requirement: The command says what was saved and what comes next
After saving, the session SHALL name the follow-up's number and title, say that the session can be closed, and that Continue in Follow-ups carries on.

#### Scenario: Saved
- **WHEN** the handover was saved as FU-15
- **THEN** the reply names FU-15 and its title and says to press Continue in Follow-ups

### Requirement: The note is kept when the Ledger cannot be reached
When the Ledger is not running, not connected to that session, or refuses the handover, the file SHALL be kept and the session SHALL say that nothing was added to Follow-ups, why, the file's name and what to do. Typing `/handover` again SHALL save the kept file and SHALL NOT write a second one, unless the work moved on.

#### Scenario: Not running
- **WHEN** `/handover` is typed while the Ledger is stopped
- **THEN** the file is kept and the reply says to start the Ledger and type `/handover` again

#### Scenario: Not connected
- **WHEN** the session has no connection to the Ledger's MCP server
- **THEN** the reply says so and points to Settings, where the connection is explained

#### Scenario: Second try
- **WHEN** the Ledger runs again and `/handover` is typed with nothing new done
- **THEN** the kept file is saved and one follow-up exists
