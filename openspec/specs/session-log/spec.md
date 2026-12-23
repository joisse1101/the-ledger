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
The Ledger SHALL store flagged issues with a kind (`issue` or `bookmark`), a title, a description, a repo, a status (`open`, `handed-over`, `resumed`, `written`, `closed`) and an optional issue link, and SHALL link each to the sessions it was found in or is worked on in. Creating an issue with a session SHALL link that session as where it was found. The statuses `handed-over` and `resumed` SHALL be used for handover issues only. A flag kept only as a bookmark (kind `bookmark`, status `open`, no issue link) SHALL not be an issue: the issue list, its counts and the Issues view SHALL leave it out, while it still counts as a flag on its session. The old status `started` SHALL no longer exist: an issue stored as `started` SHALL be read as `open` and keep its session links.

#### Scenario: Create and list
- **WHEN** an issue is created from a session
- **THEN** it is listed as open, with that session as where it was found

#### Scenario: Link a working session
- **WHEN** another session is linked to the issue
- **THEN** the issue lists both sessions, with their roles

#### Scenario: Invalid kind or status
- **WHEN** an issue is created with a kind, or updated to a status, outside the sets
- **THEN** the request is refused as invalid

#### Scenario: Card flag kept only as a flag
- **WHEN** a Timeline card is flagged with Just bookmark or Copy a prompt
- **THEN** a bookmark row is saved and linked to the session, it counts toward the card's "N flagged", and it is not listed as an issue

#### Scenario: Older store
- **WHEN** the app opens a history store holding an issue with status `started`
- **THEN** the issue is Open, still linked to its sessions, and a second start changes nothing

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
The routes that add or change checkpoints, handovers, issues, issue links, issue events and resumes SHALL refuse a request that is not from this machine, even with a valid token. These include Retry creating the issue, Link a live session, Remove link, Mark resolved and Reopen. Reads SHALL follow the usual access rules and SHALL NOT change stored state.

#### Scenario: Remote write
- **WHEN** a request from another device posts a checkpoint, links a session to an issue or reopens an issue
- **THEN** the answer is 403 and nothing is stored

#### Scenario: Remote read
- **WHEN** a request from another device reads the issues or a trace
- **THEN** it is answered under the usual access rules and nothing is written

### Requirement: Flags and notes are stored durably
The Ledger SHALL store message flags, checkpoint flags and notes in the history store, never in the rebuilt snapshot. They SHALL survive a restart, a snapshot rebuild and the deletion of the session they refer to. Deleting a session SHALL still purge its checkpoints, handovers and issue links.

#### Scenario: Survives a session delete
- **WHEN** a session with a flagged message and a flagged checkpoint is deleted
- **THEN** both flags remain with their saved text

#### Scenario: Older history store
- **WHEN** the app opens a history store made before this change
- **THEN** it adds the new tables and keeps every existing row

### Requirement: Issue events are stored durably
The Ledger SHALL store the events of a handover issue in the history store, never in the rebuilt snapshot. Rows SHALL survive a restart, a snapshot rebuild and the deletion of the session they name. An existing history store SHALL be upgraded in place without losing rows, and handovers written before this change SHALL stay valid with no issue. An issue's status SHALL always agree with its events.

#### Scenario: Survives deletion
- **WHEN** a session with a handover issue is deleted
- **THEN** the issue's events remain and name the session as deleted

#### Scenario: Older store
- **WHEN** the app opens a history store made before this change
- **THEN** it keeps every row, and handovers made before show no issue

### Requirement: Handover issues are found through their sessions
Listing issues for a session SHALL also return the handover issues the session wrote a handover for or carries. A handover issue SHALL report the session of its first handover as where it was found, and SHALL NOT count as a flag on any session.

#### Scenario: Session lookup
- **WHEN** issues are listed for a session that carries a handover issue
- **THEN** the handover issue is returned

#### Scenario: Not a flag
- **WHEN** a session has an unresolved handover issue and no other issue
- **THEN** its flag count is 0

### Requirement: The history store refuses an unknown issue status
The history store itself SHALL refuse a write that gives an issue a status outside `open`, `handed-over`, `resumed`, `written` and `closed`. Opening an older store SHALL add this refusal without losing an issue, a link, a flag, a note or an event, SHALL turn any other stored status into `open`, and SHALL NOT let a later issue reuse the number of a deleted one.

#### Scenario: Direct write of an unknown status
- **WHEN** a row with a status outside the five is inserted into or updated in the history store, past the API
- **THEN** the store refuses it and keeps its earlier content

#### Scenario: Upgrade an older store
- **WHEN** the app opens a store written before this change, with issues that have links, flags, notes and events
- **THEN** every row is still there with the same numbers, and a second start changes nothing

#### Scenario: Unknown value in an older store
- **WHEN** an older store holds an issue with a status outside the five
- **THEN** the issue is Open after the upgrade

#### Scenario: Numbers are not reused
- **WHEN** the newest issue was deleted before the upgrade and another is created after it
- **THEN** the new issue gets a higher number than the deleted one had
