## ADDED Requirements

### Requirement: log_checkpoint tool
The MCP server SHALL offer `log_checkpoint(session_id, note)`, which saves the note as a checkpoint with source `session`. It SHALL accept only a local caller, only a session that is live now, and, when the request carries an `X-Ledger-Session` header, only the session that header names. It SHALL be registered without the read-only annotation.

#### Scenario: A session writes its own note
- **WHEN** a local caller logs a note for a live session
- **THEN** a checkpoint with source `session` is saved

#### Scenario: Another session or a remote key
- **WHEN** the header names a different session, the caller is remote, or the session is not live
- **THEN** the call is an error and nothing is saved
