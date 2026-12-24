# session-log Specification

## Purpose

TBD - created by archiving change session-log-store. Update Purpose after archive.

## Requirements

### Requirement: The session log is stored durably
The Ledger SHALL store checkpoints, handovers, follow-ups and their steps in the history store, never in the rebuilt snapshot. Rows SHALL survive a restart and a snapshot rebuild. An existing history store SHALL be upgraded in place without losing rows.

#### Scenario: Survives a snapshot rebuild
- **WHEN** a checkpoint is saved and the snapshot is rebuilt
- **THEN** the checkpoint is still returned

#### Scenario: Older history store
- **WHEN** the app opens a history store made before this change
- **THEN** it adds the new tables and keeps every transcript row

### Requirement: Checkpoints
The Ledger SHALL store, per session, checkpoints with a summary, a time, a source (`ledger` or `session`) and a state (`ok` or `failed`). A failed checkpoint SHALL keep its error text. A session's checkpoints SHALL be listed newest first.

#### Scenario: Add and list
- **WHEN** two checkpoints are added to a session
- **THEN** listing returns both, the later one first

#### Scenario: Unknown session
- **WHEN** a checkpoint is added for a session no transcript or live entry knows
- **THEN** the request is refused as not found

#### Scenario: Empty summary
- **WHEN** an `ok` checkpoint has an empty summary
- **THEN** the request is refused as invalid

### Requirement: Handovers
The Ledger SHALL store a handover per session as its text plus a pointer to where it was saved, and SHALL return the latest one.

#### Scenario: Latest wins
- **WHEN** a session gets two handovers
- **THEN** reading the handover returns the later one

#### Scenario: None yet
- **WHEN** a session has no handover
- **THEN** reading it is answered as not found

### Requirement: Timeline read API
The API SHALL return one card per session in the chosen window, newest activity first. A card SHALL carry the title, project, branch, the first prompt as why the session started, the typed session status, its label and Quiet value, the latest checkpoint, the number of checkpoints, the number of flags and the handover, if any. The number of flags SHALL be the session's flagged checkpoints plus its flagged messages plus the follow-ups flagged on the session itself that are not Done. The response SHALL also carry the number of cards per status.

#### Scenario: Card content
- **WHEN** a session with a first prompt, a checkpoint and one Waiting follow-up on the session is on the Timeline
- **THEN** its card shows the prompt as why, the checkpoint as latest and a flag count of 1

#### Scenario: Messages and checkpoints count
- **WHEN** a session has one flagged checkpoint and two flagged messages, one of them with a GitHub issue
- **THEN** its flag count is 3

#### Scenario: Bookmark counts
- **WHEN** a session's only flag is a bookmarked message
- **THEN** its flag count is 1

#### Scenario: Live and ended status
- **WHEN** a session is in the live registry as `busy`, and another is not
- **THEN** the first card is `working` and the second is `ended`

#### Scenario: Handed over
- **WHEN** a live session is idle and its handover is Waiting
- **THEN** its card status is `handed-over`

### Requirement: Timeline filters
The Timeline SHALL filter by range (`day`, `week`, `month`; default `week`) or by chosen months (`YYYY-MM`, which replace the range), by project, by status (`all`, `ongoing`, `ended`, `handed-over`) and by flagged only. `ongoing` SHALL mean Working, Working in background, Needs you and Your turn; `ended` SHALL mean Ended. The value `completed` SHALL be accepted as `ended`. A session with no status SHALL match only `all`. The counts SHALL ignore the status filter. The transcripts list and the progress report SHALL take the same status values.

#### Scenario: Range
- **WHEN** one session was updated an hour ago and another 3 days ago and the range is `day`
- **THEN** only the first is returned

#### Scenario: Months
- **WHEN** months `2024-01` are chosen
- **THEN** only sessions updated in January 2024 are returned, whatever the range

#### Scenario: Status and flagged
- **WHEN** the status is `ended` and flagged only is on
- **THEN** only ended sessions with at least one open flagged issue are returned

#### Scenario: Old value
- **WHEN** the status is `completed`
- **THEN** the result is the same as for `ended`

#### Scenario: Counts stay whole
- **WHEN** the status filter is `ongoing`
- **THEN** the counts still include the ended sessions

#### Scenario: Bad value
- **WHEN** the range, a month or the status is not in its set
- **THEN** the request is refused as invalid

### Requirement: Writes need a local request
The routes that add or change checkpoints, handovers, flags and follow-ups SHALL refuse a request that is not from this machine, even with a valid token. These include the retry that makes a handover's follow-up, linking a session, Undo, Mark done and Reopen. Reads SHALL follow the usual access rules and SHALL NOT change stored state.

#### Scenario: Remote write
- **WHEN** a request from another device posts a checkpoint, links a session to a follow-up or reopens a follow-up
- **THEN** the answer is 403 and nothing is stored

#### Scenario: Remote read
- **WHEN** a request from another device reads the follow-ups or a history
- **THEN** it is answered under the usual access rules and nothing is written

### Requirement: Flags and notes are stored durably
The Ledger SHALL store message flags, checkpoint flags, note flags and notes in the history store, never in the rebuilt snapshot. They SHALL survive a restart, a snapshot rebuild and the deletion of the session they refer to. Deleting a session SHALL still purge its checkpoints and handovers.

#### Scenario: Survives a session delete
- **WHEN** a session with a flagged message and a flagged checkpoint is deleted
- **THEN** both flags remain with their saved text

#### Scenario: Older history store
- **WHEN** the app opens a history store made before this change
- **THEN** it adds the new tables and keeps every existing row

### Requirement: The history store refuses an unknown follow-up kind or status
The history store itself SHALL refuse a write that gives a follow-up a kind outside Fix later, Bookmark and Handover, or a status outside Waiting, Picked up and Done. It SHALL NOT let a later follow-up reuse the number of a deleted one.

#### Scenario: Direct write of an unknown status
- **WHEN** a row with a status outside the three is inserted into or updated in the history store, past the API
- **THEN** the store refuses it and keeps its earlier content

#### Scenario: Upgrade an older store
- **WHEN** the app opens an older store, with issues that have links, flags, notes and events
- **THEN** every issue is a follow-up with the same number, and a second start changes nothing

#### Scenario: Unknown value in an older store
- **WHEN** an older store holds an issue with a status outside its five
- **THEN** its follow-up is Waiting after the upgrade

#### Scenario: Numbers are not reused
- **WHEN** the newest issue was deleted before the upgrade and a follow-up is made after it
- **THEN** the new follow-up gets a higher number than the deleted issue had
