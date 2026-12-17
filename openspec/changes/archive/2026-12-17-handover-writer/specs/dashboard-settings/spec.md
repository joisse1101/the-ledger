## ADDED Requirements

### Requirement: Handover minutes setting
Settings SHALL let the user choose how many minutes a session waits in Your turn before the Ledger writes its handover, a whole number from 5 to 240 (20 until set). The value SHALL be saved under `handover.after_minutes`, validated (any other value is refused with a reason) and readable and changeable from the local machine only. The control SHALL state that each handover sends the transcript to Claude and counts against the user's plan usage.

#### Scenario: Save
- **WHEN** the user saves 45
- **THEN** `GET /api/settings` returns `handover.after_minutes` 45

#### Scenario: Invalid value
- **WHEN** a request sets 3
- **THEN** it is refused as invalid and nothing is saved
