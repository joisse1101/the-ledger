## MODIFIED Requirements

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
