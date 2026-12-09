# Spec Delta

## ADDED Requirements

### Requirement: A session host that fails to start leaves a record of why
The output of the terminal session host, including a crash while it starts, SHALL be written to a log file in the app's data folder, so the cause of a failed start can be read afterwards. The log SHALL NOT grow without limit.

#### Scenario: Host crashes while starting
- **WHEN** the session host exits with an error before it is ready, for example because a module it imports is missing
- **THEN** its error output, including the traceback, is in the host log file

#### Scenario: The unavailable error points to the log
- **WHEN** a terminal request fails because the host did not start in time
- **THEN** the response is 503, its message names the host log file and the end of the host's output is written to the backend's own log

#### Scenario: Many starts over time
- **WHEN** the host has been started many times
- **THEN** the log holds the newest output and stays within a fixed size
