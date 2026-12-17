## ADDED Requirements

### Requirement: The history store also holds the session log
`history.db` SHALL also hold the session-log tables (checkpoints, handovers, flagged issues and their session links). They SHALL be created in `history.db` only, never in the snapshot, and SHALL never be wiped by a refresh.

#### Scenario: Snapshot has no log tables
- **WHEN** the snapshot is created
- **THEN** it has no session-log tables

#### Scenario: Refresh keeps the log
- **WHEN** the snapshot refreshes
- **THEN** the session-log rows are unchanged
