## ADDED Requirements

### Requirement: Flagging actions stay on this PC
Flagging an issue, drafting its prompt, starting a session from it and writing it as a GitHub issue SHALL accept only requests from this PC. A remote device SHALL get 403 even with a valid token, and the Timeline SHALL not show the flag button or the Issues actions to it.

#### Scenario: Remote device
- **WHEN** a remote device calls `POST /api/issues/draft`, `/api/issues/{id}/start-session` or `/api/issues/{id}/write`
- **THEN** the answer is 403
