## ADDED Requirements

### Requirement: The hook records the terminal link
On every session start the lineage hook SHALL, when given a terminals file, append one JSON line holding the session id, the time, the working folder, the chain of parent processes (name, id, start time) and the VS Code process id from the environment when set. It SHALL print nothing and exit 0 whatever happens, and a failure to write SHALL NOT stop the other jobs of the hook.

#### Scenario: Link recorded
- **WHEN** a session starts and the hook has a terminals file
- **THEN** one line for that session with a non-empty process chain is appended

#### Scenario: No terminals file
- **WHEN** the hook has no terminals file
- **THEN** nothing is recorded and the other jobs run as before

#### Scenario: Unwritable file
- **WHEN** the terminals file cannot be written
- **THEN** the hook prints nothing, exits 0 and still records the lineage link
