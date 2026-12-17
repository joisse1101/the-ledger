## ADDED Requirements

### Requirement: Checkpoint interval setting
Settings SHALL let the user choose how often the Ledger writes checkpoints, 1 hour or 2 hours (1 hour until set). The value SHALL be saved with the other settings under `checkpoints.interval_hours`, validated (any other value is refused with a reason) and readable and changeable from the local machine only.

#### Scenario: Save
- **WHEN** the user picks 2 h
- **THEN** `GET /api/settings` returns `checkpoints.interval_hours` 2

#### Scenario: Invalid value
- **WHEN** a request sets 3
- **THEN** it is refused as invalid and nothing is saved
