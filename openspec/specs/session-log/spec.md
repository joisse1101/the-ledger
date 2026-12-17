# session-log Specification

## Purpose

TBD - created by archiving change session-log-store. Update Purpose after archive.

## Requirements

### Requirement: The session log is stored durably
The Ledger SHALL store checkpoints, handovers, flagged issues and the links between issues and sessions in the history store, never in the rebuilt snapshot. Rows SHALL survive a restart and a snapshot rebuild. An existing history store SHALL be upgraded in place without losing rows.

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

### Requirement: Flagged issues
The Ledger SHALL store flagged issues with a kind (`issue` or `bookmark`), a title, a description, a repo, a status (`open`, `started`, `written`, `closed`) and an optional issue link, and SHALL link each to the sessions it was found in or is worked on in. Creating an issue with a session SHALL link that session as where it was found.

#### Scenario: Create and list
- **WHEN** an issue is created from a session
- **THEN** it is listed as open, with that session as where it was found

#### Scenario: Link a working session
- **WHEN** another session is linked to the issue
- **THEN** the issue lists both sessions, with their roles

#### Scenario: Invalid kind or status
- **WHEN** an issue is created with a kind, or updated to a status, outside the sets
- **THEN** the request is refused as invalid

### Requirement: Timeline read API
The API SHALL return one card per session in the chosen window, newest activity first. A card SHALL carry the title, project, branch, the first prompt as why the session started, the typed session status, its label and Quiet value, the latest checkpoint, the number of checkpoints, the number of open flagged issues and the handover, if any. The response SHALL also carry the number of cards per status.

#### Scenario: Card content
- **WHEN** a session with a first prompt, a checkpoint and one open flagged issue is on the Timeline
- **THEN** its card shows the prompt as why, the checkpoint as latest and a flag count of 1

#### Scenario: Live and ended status
- **WHEN** a session is in the live registry as `busy`, and another is not
- **THEN** the first card is `working` and the second is `ended`

#### Scenario: Handed over
- **WHEN** a live session is idle and has a handover
- **THEN** its card status is `handed-over`

### Requirement: Timeline filters
The Timeline SHALL filter by range (`day`, `week`, `month`; default `week`) or by chosen months (`YYYY-MM`, which replace the range), by project, by status (`all`, `ongoing`, `completed`, `handed-over`) and by flagged only. `ongoing` SHALL mean every status except Ended and Handed over; `completed` SHALL mean Ended. The counts SHALL ignore the status filter.

#### Scenario: Range
- **WHEN** one session was updated an hour ago and another 3 days ago and the range is `day`
- **THEN** only the first is returned

#### Scenario: Months
- **WHEN** months `2024-01` are chosen
- **THEN** only sessions updated in January 2024 are returned, whatever the range

#### Scenario: Status and flagged
- **WHEN** the status is `completed` and flagged only is on
- **THEN** only ended sessions with at least one open flagged issue are returned

#### Scenario: Counts stay whole
- **WHEN** the status filter is `ongoing`
- **THEN** the counts still include the ended sessions

#### Scenario: Bad value
- **WHEN** the range, a month or the status is not in its set
- **THEN** the request is refused as invalid

### Requirement: Writes need a local request
The routes that add or change checkpoints, handovers and issues SHALL refuse a request that is not from this machine, even with a valid token. Reads SHALL follow the usual access rules.

#### Scenario: Remote write
- **WHEN** a request from another device posts a checkpoint
- **THEN** the answer is 403 and nothing is stored
