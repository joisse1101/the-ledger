# Spec Delta

## MODIFIED Requirements

### Requirement: Listing sessions with filters
The endpoint SHALL offer a tool that lists sessions filtered by any of project, git branch, worktree, Claude Code version and a text search, sorted by any field the Sessions page sorts by, in either direction, and paged by offset and a limit of at most 200. Each page SHALL report the total number of matching sessions. Each listed session SHALL carry the id of its parent session, or none for a top-level session.

#### Scenario: Sessions of one project and branch
- **WHEN** a client lists sessions with project `the-ledger` and branch `feat/ledger-mcp`
- **THEN** only sessions recorded in that project on that branch are returned, with the total that match

#### Scenario: Paging through a long list
- **GIVEN** 250 sessions match
- **WHEN** a client asks for limit 200 at offset 0, then limit 200 at offset 200
- **THEN** it receives 200 sessions, then the remaining 50, and both pages report a total of 250

#### Scenario: Limit above the maximum
- **WHEN** a client asks for a limit above 200
- **THEN** the tool returns an error saying the limit is too large and returns no sessions

#### Scenario: Child session in a list
- **WHEN** a client lists sessions and one of them is a child of `mock-session-a`
- **THEN** that session's entry carries `mock-session-a` as its parent session id

### Requirement: Getting one session
The endpoint SHALL offer a tool that returns one session's summary and details, the same data the dashboard's session detail shows, given its session id. That includes its parent session id, its subagents with their type, model, times and estimated cost, and the ids of its child sessions. An id that is not well-formed (letters, digits and dashes only) or names no recorded session SHALL return an error and no data.

#### Scenario: Known session
- **WHEN** a client asks for a recorded session by its id
- **THEN** it receives that session's summary and details

#### Scenario: Session with helpers
- **WHEN** a client asks for a session that started one subagent and one child session
- **THEN** the result lists the subagent with its estimated cost and the child session's id

#### Scenario: Malformed id
- **WHEN** a client asks for a session with the id `../secrets`
- **THEN** the tool returns an error and reads no file
