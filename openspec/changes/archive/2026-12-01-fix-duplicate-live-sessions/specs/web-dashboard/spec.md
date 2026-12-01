# Spec Delta

## ADDED Requirements

### Requirement: Each live session appears once in the Live list
The Live list SHALL show one row per session id, even when more than one Claude Code process runs that session. The row SHALL show the data of the most recently updated process, and its Process ID column SHALL list every process id that runs the session. Re-sorting or refreshing the list SHALL never add rows for a session already shown.

#### Scenario: Two processes run one session
- **WHEN** two Claude Code processes are registered with the same session id
- **THEN** the Live list shows one row for that session, and its Process ID column lists both process ids

#### Scenario: The newer process's data is shown
- **WHEN** two processes run the same session and one was updated more recently
- **THEN** the row's status, title and updated time come from the more recently updated process

#### Scenario: Answering a prompt does not duplicate rows
- **WHEN** the user answers a prompt for a session that two processes run, and the list refreshes and re-sorts
- **THEN** the Live list still shows exactly one row for that session

#### Scenario: A repeated session id from the server is shown once
- **WHEN** the Live response holds two items with the same session id
- **THEN** the page shows one row for that session id
