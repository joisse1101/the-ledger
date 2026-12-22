## ADDED Requirements

### Requirement: get_issue_trace tool
The server SHALL offer a read-only tool `get_issue_trace(issue_id)` that returns where a handover issue went: the issue (id, title, status, repo), the session that carries it now or last carried it, and its events oldest first, each with its kind, time, how it was found, session id, session title and handover file name, plus the evidence count and the same text as the "For tools" panel's Copy as text. It SHALL return no handover text and SHALL change nothing. An unknown issue SHALL be an error. For an issue that is not a handover issue it SHALL return its status and its resolved and reopened events.

#### Scenario: Resumed issue
- **WHEN** a tool asks for the trace of an issue resumed in a new session
- **THEN** it gets the status Resumed, the carrier's session id and the handover and resume events

#### Scenario: Unknown issue
- **WHEN** the issue id does not exist
- **THEN** the tool reports an error

#### Scenario: Read only
- **WHEN** the tool is called before the snapshot noticed a resume
- **THEN** it returns the stored events and records nothing
