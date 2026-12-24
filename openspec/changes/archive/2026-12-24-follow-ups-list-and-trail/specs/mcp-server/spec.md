# Spec Delta

## ADDED Requirements

### Requirement: get_follow_up_trace tool
The server SHALL offer a read-only tool `get_follow_up_trace(number)` that returns the follow-up (number, kind, title, status, project), the session that continues it, and its steps oldest first, each with its kind, time, how it was found, session id, session title and handover file name, plus the same facts as text. It SHALL return no handover text and SHALL change nothing.

#### Scenario: Continued handover
- **WHEN** a tool asks for a handover that a new session continued
- **THEN** it gets the status Done, the new session's id and the handover and pickup steps

#### Scenario: Unknown number
- **WHEN** no follow-up has that number
- **THEN** the tool reports an error

#### Scenario: Read only
- **WHEN** the tool is called before the Ledger noticed a pickup
- **THEN** it returns the stored steps and records nothing

## REMOVED Requirements

### Requirement: get_issue_trace tool
**Reason**: Follow-ups replace issues.
**Migration**: Call `get_follow_up_trace` with the same number.
