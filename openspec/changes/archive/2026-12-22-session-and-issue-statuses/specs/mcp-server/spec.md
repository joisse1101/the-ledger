## MODIFIED Requirements

### Requirement: list_live_sessions reports the typed status
The `list_live_sessions` tool SHALL return, for each session, the typed `status` (absent when it cannot be read), its `status_label`, `status_raw`, `waiting_for` and `quiet_minutes`, the same values `/api/live` returns, and SHALL NOT return the registry word as `status`. Wherever a tool takes a status filter it SHALL accept `all`, `ongoing`, `handed-over` and `ended`, and SHALL accept `completed` as `ended`.

#### Scenario: Background shell session
- **WHEN** a session's registry status is `shell`
- **THEN** the tool returns status `working-in-background`

#### Scenario: Old filter word
- **WHEN** a caller filters by `completed`
- **THEN** the result is the same as for `ended`
