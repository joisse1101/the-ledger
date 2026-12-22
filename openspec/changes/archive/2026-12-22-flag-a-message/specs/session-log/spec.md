## ADDED Requirements

### Requirement: Flags and notes are stored durably
The Ledger SHALL store message flags, checkpoint flags and notes in the history store, never in the rebuilt snapshot. They SHALL survive a restart, a snapshot rebuild and the deletion of the session they refer to. Deleting a session SHALL still purge its checkpoints, handovers and issue links.

#### Scenario: Survives a session delete
- **WHEN** a session with a flagged message and a flagged checkpoint is deleted
- **THEN** both flags remain with their saved text

#### Scenario: Older history store
- **WHEN** the app opens a history store made before this change
- **THEN** it adds the new tables and keeps every existing row

## MODIFIED Requirements

### Requirement: Timeline read API
The API SHALL return one card per session in the chosen window, newest activity first. A card SHALL carry the title, project, branch, the first prompt as why the session started, the typed session status, its label and Quiet value, the latest checkpoint, the number of checkpoints, the number of flags and the handover, if any. The number of flags SHALL be the session's flagged checkpoints plus its flagged messages plus its open flagged issues that no message or checkpoint flag created, so one problem is never counted twice. The response SHALL also carry the number of cards per status.

#### Scenario: Card content
- **WHEN** a session with a first prompt, a checkpoint and one open flagged issue is on the Timeline
- **THEN** its card shows the prompt as why, the checkpoint as latest and a flag count of 1

#### Scenario: Messages and checkpoints count
- **WHEN** a session has one flagged checkpoint and two flagged messages, one of them filed as an issue
- **THEN** its flag count is 3

#### Scenario: Bookmark counts
- **WHEN** a session's only flag is a bookmarked message
- **THEN** its flag count is 1 and the card shows no issue line

#### Scenario: Live and ended status
- **WHEN** a session is in the live registry as `busy`, and another is not
- **THEN** the first card is `working` and the second is `ended`

#### Scenario: Handed over
- **WHEN** a live session is idle and has a handover
- **THEN** its card status is `handed-over`
