## ADDED Requirements

### Requirement: Handed over in the live list
`/api/live` SHALL give a live session the status `handed-over` when its registry state is idle and it has a handover written after its last change (the later of its registry update and its transcript's last write). A session that changed after the handover, or is not idle, SHALL have its ordinary status, and a session that is no longer live SHALL be Ended even when it has a handover. The Timeline and the transcripts list SHALL use the same rule.

#### Scenario: Handed over, then used again
- **WHEN** a handed-over session gets a new prompt
- **THEN** it is Working, and Your turn (not Handed over) when the turn ends, until a new handover is written

#### Scenario: Process gone
- **WHEN** a handed-over session's process exits
- **THEN** it is Ended and its handover stays readable
