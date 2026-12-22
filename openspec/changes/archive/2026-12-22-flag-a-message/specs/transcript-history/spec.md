## ADDED Requirements

### Requirement: The history store also holds flags and notes
`history.db` SHALL also hold the tables of message flags, checkpoint flags and notes. They SHALL be created in `history.db` only, never in the snapshot, SHALL never be wiped by a refresh, and SHALL not be deleted when a session is deleted. Foreign keys SHALL be enforced on every connection to the store.

#### Scenario: Snapshot has no flag tables
- **WHEN** the snapshot is created
- **THEN** it has no flag or note tables

#### Scenario: Foreign key enforced
- **WHEN** a flag is saved with an issue id that does not exist
- **THEN** the write is refused

### Requirement: Flagged only counts flags
`flagged_only` on the sessions list, the Timeline and the progress report SHALL keep a session that has at least one flagged message, flagged checkpoint or open flagged issue.

#### Scenario: Bookmarked message
- **WHEN** the list is asked for `flagged_only` and one session has only a bookmarked message
- **THEN** that session is returned
