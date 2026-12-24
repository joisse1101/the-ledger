# Spec Delta

## MODIFIED Requirements

### Requirement: get_issue_trace tool
The server SHALL offer a read-only tool `get_issue_trace(issue_id)`, where the id is a follow-up's number. It SHALL return the follow-up (number, kind, title, status, project), the session that continues it, and its steps oldest first, each with its kind, time, how it was found, session id, session title and handover file name, plus the same facts as text. It SHALL return no handover text and SHALL change nothing. An unknown number SHALL be an error.

#### Scenario: Resumed issue
- **WHEN** a tool asks for a handover that a new session continued
- **THEN** it gets the status Done, the new session's id and the handover and pickup steps

#### Scenario: Unknown issue
- **WHEN** no follow-up has that number
- **THEN** the tool reports an error

#### Scenario: Read only
- **WHEN** the tool is called before the snapshot noticed a pickup
- **THEN** it returns the stored steps and records nothing
