# handover-writer Specification

## Purpose

TBD - created by archiving change handover-writer. Update Purpose after archive.

## Requirements

### Requirement: Handover after a quiet spell
The Ledger SHALL write a handover for a live session that has been Your turn, with nothing running, for at least the set number of minutes (`handover.after_minutes`, 20 by default) and has no current handover. It SHALL ask Claude Sonnet through the user's Claude Code login, headless and excluded from Live and the Timeline. The handover SHALL cover the goal, what is done, open decisions, the next step and the files touched. A session that is Working, Working in background or Needs you SHALL never be handed over.

#### Scenario: Idle long enough
- **WHEN** a session has been Your turn for the set minutes
- **THEN** a handover is saved and the session is Handed over

#### Scenario: Not idle long enough, or busy
- **WHEN** a session was Your turn for less than the set minutes, or runs a shell, a subagent or a turn
- **THEN** no handover is written

### Requirement: Saved to project memory
The Ledger SHALL save each handover in the handovers table with the file name as its pointer, and as a Markdown file in the session folder's Claude Code project memory folder, listing it in that folder's `MEMORY.md` without removing other lines or listing it twice. When the memory folder cannot be written, the handover SHALL still be kept in the table with an empty pointer.

#### Scenario: Memory file
- **WHEN** a handover is written
- **THEN** a file with its text exists in the project's memory folder and `MEMORY.md` lists it once

### Requirement: Failed handover and retry
A failed run SHALL be remembered once per quiet spell and SHALL NOT be retried by the timer. The Timeline card SHALL carry the failure while the session is Your turn and unchanged since, and its status SHALL stay Your turn. `POST /api/sessions/{id}/handover/retry` SHALL write the handover at once, answer 409 with the reason when it fails or when the session is not Your turn, and be refused for a request that is not from this machine.

#### Scenario: Failure
- **WHEN** Claude cannot be reached
- **THEN** the card shows the failure and a Retry, and the timer does not try again

#### Scenario: Retry succeeds
- **WHEN** the user retries and Claude answers
- **THEN** the failure is cleared and the session is Handed over

### Requirement: Resume from handover
`POST /api/sessions/{id}/resume-from-handover` SHALL start a fresh session in the folder the session ran in, taken from the server's records and checked against the offered start targets, and send it the session's latest handover as its first message. It SHALL answer 404 when the session has no handover, 403 for a folder that is not a start target, 422 for a folder that no longer exists, and SHALL NOT accept a path. It SHALL be refused for a request that is not from this machine and SHALL need the CSRF header. A start whose message could not be delivered SHALL still return the running session with `seeded` false.

#### Scenario: Same folder
- **WHEN** a local request resumes a handed-over session
- **THEN** a new session starts in the same folder with the handover as its first message

#### Scenario: Remote device
- **WHEN** a paired device sends the request
- **THEN** it is refused with 403 and nothing starts
