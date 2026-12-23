# Spec Delta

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

## ADDED Requirements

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
