# Spec Delta

## MODIFIED Requirements

### Requirement: One new flag makes one follow-up
Every flag the user saves on a session, a message, a checkpoint or a note, and every handover, SHALL make exactly one follow-up, saved together with the flag. A follow-up SHALL keep a title, an optional note, the project, where it was flagged, when, and its linked issues, if any. It SHALL stay readable after its session is deleted.

#### Scenario: Message bookmarked
- **WHEN** a message is flagged as a bookmark
- **THEN** one Bookmark follow-up exists that names the message and its session

#### Scenario: Two flags in one session
- **WHEN** two messages of one session are flagged
- **THEN** two follow-ups exist

#### Scenario: Saving fails halfway
- **WHEN** the flag is stored but its follow-up cannot be
- **THEN** neither is kept

#### Scenario: Session deleted
- **WHEN** the session of a follow-up is deleted
- **THEN** the follow-up keeps its title, note and session title, and says the session is deleted

## ADDED Requirements

### Requirement: A follow-up holds a list of linked issues
A follow-up of any kind SHALL hold any number of linked issues. Every answer that describes a follow-up, or a flag with its follow-up, SHALL carry them as a list in the order they were linked, each with its link, whether it is on GitHub or GitLab, its server, repo and number, its last known status and title, and when it was last checked. A follow-up without linked issues SHALL carry an empty list.

#### Scenario: Two issues
- **WHEN** a follow-up with two linked issues is read
- **THEN** both are in its list, the one linked first in front

#### Scenario: Never checked
- **WHEN** an issue was linked and never checked
- **THEN** its status is Not checked, and it has no title and no check time

#### Scenario: Same issue twice
- **WHEN** an issue that is already linked to a follow-up is written to it again, even past the API
- **THEN** it is refused and the list is unchanged

### Requirement: An older single link becomes a linked issue
Opening a history store in which a follow-up holds one issue link SHALL turn each link into a linked issue of the same follow-up, in one step that either completes or changes nothing. Before that the Ledger SHALL save a copy of the store next to it. A link that cannot be read as an issue SHALL be kept as text at the end of the follow-up's note.

#### Scenario: Link moved
- **WHEN** an older store holds a follow-up with a GitHub issue link
- **THEN** the follow-up has that issue as its one linked issue, Not checked

#### Scenario: Unreadable link
- **WHEN** the older link is not the address of an issue
- **THEN** the follow-up's note ends with the link, and it has no linked issue

#### Scenario: Second start
- **WHEN** the upgraded store is opened again
- **THEN** nothing changes and no other copy is saved

#### Scenario: Upgrade fails
- **WHEN** the upgrade stops halfway
- **THEN** the store holds the older data unchanged

#### Scenario: Store from before follow-ups
- **WHEN** a store that still holds issues is opened
- **THEN** each filed issue's link is a linked issue of its follow-up
