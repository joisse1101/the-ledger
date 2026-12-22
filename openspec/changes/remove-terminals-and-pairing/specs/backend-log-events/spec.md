# Spec Delta

## MODIFIED Requirements

### Requirement: A change of state is logged once, after it succeeds
Every operation that changes stored or running state SHALL log exactly one INFO event when it has succeeded: a file stored, downloaded or deleted, a download link issued, an MCP key created or revoked, settings saved, a prompt answered, auto-approve switched, Remote mode requested on or off, a session or project deleted, and a rescan completed.

#### Scenario: Session deleted
- **WHEN** a session's transcript is deleted
- **THEN** one INFO event `session.delete` with the session ID and `result` `ok` is logged, and none is logged when the delete is refused

#### Scenario: Remote mode switched
- **WHEN** Remote mode is switched on from the dashboard
- **THEN** one INFO event `remote.enable` is logged with the request's `trace_id`

### Requirement: A refused or failed operation logs why
An operation that is refused, skipped or fails SHALL log one event at WARNING for an expected refusal or skipped data (a full disk, an unreadable state file, a skipped entry, a failed worktree add) and at ERROR for an unexpected failure, with `result` naming the reason and the error type as an attribute. An unexpected failure SHALL include its traceback.

#### Scenario: Disk full
- **WHEN** a file upload fails because the disk is full
- **THEN** a WARNING event `file_drop.upload` with `result` `disk_full` is logged and the caller still receives its 507 response

#### Scenario: Unreadable state file
- **WHEN** the MCP key file cannot be read at startup
- **THEN** a WARNING event `mcp_key.unreadable` names the file and the error type

#### Scenario: Unexpected failure
- **WHEN** Remote mode fails with an exception nobody planned for
- **THEN** an ERROR event `remote.failed` carries the traceback

### Requirement: What no event may contain
No log event SHALL contain a transcript's text, a file's contents, a tool's input, an access token, an MCP key value, a download ticket or a sign-in code. A path under a user's folders SHALL be reduced to its last name segment unless the event is a failure that cannot be diagnosed without the full path.

#### Scenario: Worktree failure
- **WHEN** a worktree add fails
- **THEN** the WARNING event may carry the path because the failure cannot be diagnosed without it, and carries no other personal data

#### Scenario: Normal event
- **WHEN** any success event names a project folder
- **THEN** it carries the folder's last name segment only

## REMOVED Requirements

### Requirement: Device pairing events carry identifiers only
**Reason**: Device pairing is removed with the terminals, so its events and its device store no longer exist.
**Migration**: None. Another device signs in with the access token from the sign-in QR code.

### Requirement: Terminal events name the session, target and caller
**Reason**: Terminal sessions are removed, so `terminal.*` events are no longer written. `git_worktree.add_failed` stays with the worktree code that still uses it.
**Migration**: None.

### Requirement: The terminal host logs its lifecycle as events
**Reason**: The terminal session host is removed.
**Migration**: None.

### Requirement: The terminal host logs what goes wrong as warnings
**Reason**: The terminal session host is removed.
**Migration**: None.
