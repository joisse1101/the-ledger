## MODIFIED Requirements

### Requirement: Writes need a local request
The routes that add or change checkpoints, handovers, issues, issue links, issue events and resumes SHALL refuse a request that is not from this machine, even with a valid token. These include Retry creating the issue, Link a live session, Remove link, Mark resolved and Reopen. Reads SHALL follow the usual access rules and SHALL NOT change stored state.

#### Scenario: Remote write
- **WHEN** a request from another device posts a checkpoint, links a session to an issue or reopens an issue
- **THEN** the answer is 403 and nothing is stored

#### Scenario: Remote read
- **WHEN** a request from another device reads the issues or a trace
- **THEN** it is answered under the usual access rules and nothing is written

## ADDED Requirements

### Requirement: Issue events are stored durably
The Ledger SHALL store the events of a handover issue in the history store, never in the rebuilt snapshot. Rows SHALL survive a restart, a snapshot rebuild and the deletion of the session they name. An existing history store SHALL be upgraded in place without losing rows, and handovers written before this change SHALL stay valid with no issue. An issue's status SHALL always agree with its events.

#### Scenario: Survives deletion
- **WHEN** a session with a handover issue is deleted
- **THEN** the issue's events remain and name the session as deleted

#### Scenario: Older store
- **WHEN** the app opens a history store made before this change
- **THEN** it keeps every row, and handovers made before show no issue

### Requirement: Handover issues are found through their sessions
Listing issues for a session SHALL also return the handover issues the session wrote a handover for or carries. A handover issue SHALL report the session of its first handover as where it was found, and SHALL NOT count as a flag on any session.

#### Scenario: Session lookup
- **WHEN** issues are listed for a session that carries a handover issue
- **THEN** the handover issue is returned

#### Scenario: Not a flag
- **WHEN** a session has an unresolved handover issue and no other issue
- **THEN** its flag count is 0
