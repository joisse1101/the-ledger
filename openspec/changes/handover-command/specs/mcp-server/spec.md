# Spec Delta

## ADDED Requirements

### Requirement: save_handover tool
The server SHALL offer `save_handover(session_id, file_name, note)`, which saves a handover file from that session's project memory folder as the session's handover, makes or updates its follow-up, and returns the follow-up's number and title. It SHALL accept only a caller on this PC, only a session that is live now and, when the request names its own session, only that one. It SHALL NOT start a Claude run and SHALL be registered without the read-only annotation.

#### Scenario: Saved
- **WHEN** a live session saves its handover file
- **THEN** a Waiting Handover follow-up exists and its number is returned

#### Scenario: Same file again
- **WHEN** the session saves again while its handover is Waiting
- **THEN** the same follow-up is updated and there is no second one

#### Scenario: Another session or a remote key
- **WHEN** the caller is remote, names another session, or the session is not live
- **THEN** the call is an error and nothing is saved

### Requirement: save_handover reads only a handover file
The tool SHALL read only a file directly inside that session's project memory folder whose name starts with `handover-` and ends with `.md`. A path, a link that leads elsewhere, a missing, an empty or a too long file SHALL be an error that says which, and nothing SHALL be saved.

#### Scenario: Path instead of a name
- **WHEN** the file name holds a folder or `..`
- **THEN** the call is an error and no file is read

#### Scenario: Too long
- **WHEN** the file is longer than 8,000 characters
- **THEN** the call is an error that names the limit

## MODIFIED Requirements

### Requirement: The MCP tools only read
The endpoint SHALL offer only tools that read data, except `log_checkpoint` and `save_handover`, with which a live session on this PC adds its own note or handover. No tool SHALL delete, change settings, answer a prompt, switch Remote mode, open a window, or change any other stored state than a key's last-used time.

#### Scenario: No action tools are listed
- **WHEN** a client lists the endpoint's tools
- **THEN** every tool except those two reads data, and only those two lack the read-only annotation
