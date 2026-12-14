## MODIFIED Requirements

### Requirement: A portal session's prompt waits until answered
A portal session has no terminal dialog, so its pending prompt SHALL stay open until a person or auto-approve answers it, or the session ends. It SHALL NOT be answered by a timeout. A portal session has no Stop control, so ending the session is the only way to cancel a turn that waits on a prompt.

#### Scenario: Unanswered for an hour
- **WHEN** a portal session's prompt is not answered for an hour
- **THEN** it is still pending and can still be answered

#### Scenario: Stopped while waiting
- **WHEN** the user ends the session while a prompt is pending
- **THEN** the prompt is withdrawn from every surface and the session is listed as ended
