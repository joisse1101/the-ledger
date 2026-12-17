## ADDED Requirements

### Requirement: list_live_sessions reports the typed status
The `list_live_sessions` tool SHALL return, for each session, the typed `status`, its `status_label`, `status_raw`, `waiting_for` and `quiet_minutes`, the same values `/api/live` returns, and SHALL NOT return the registry word as `status`.

#### Scenario: Background shell session
- **WHEN** a session's registry status is `shell`
- **THEN** the tool returns status `working-in-background`
