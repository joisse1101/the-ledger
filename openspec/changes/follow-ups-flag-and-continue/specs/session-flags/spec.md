# Spec Delta

## ADDED Requirements

### Requirement: Flag a checkpoint row
The Ledger SHALL let the user flag any row of a session's checkpoint history (a checkpoint, a note written by the session, or the Started row), once, from this PC only, as Fix later or Bookmark, with an optional note of any length. The flag SHALL keep the row's time and text, so that it survives the session's deletion.

#### Scenario: Long note
- **WHEN** a checkpoint is flagged with a note of 500 characters
- **THEN** the whole note is saved on its follow-up

#### Scenario: Flagged twice
- **WHEN** a flagged row is flagged again
- **THEN** the request is refused as a conflict and nothing changes

### Requirement: Flag a session
The Ledger SHALL let the user flag a whole session as Fix later or Bookmark, from this PC only, as often as the user wants. Each flag SHALL make its own follow-up.

#### Scenario: Two flags
- **WHEN** one session is flagged as Fix later and then as Bookmark
- **THEN** two follow-ups name that session

#### Scenario: Unknown session
- **WHEN** the session does not exist
- **THEN** the request is refused as not found and nothing is saved

### Requirement: Flag a note
The Ledger SHALL let the user flag a note once, from this PC only, as Fix later or Bookmark. A handover of a note SHALL be refused. The note SHALL stay as it is.

#### Scenario: Flag
- **WHEN** a note is flagged as Fix later
- **THEN** a Waiting follow-up holds the note's text and the note is unchanged

#### Scenario: Hand over a note
- **WHEN** a handover is asked for a note
- **THEN** the request is refused as invalid

### Requirement: A GitHub issue comes after the follow-up
Creating a GitHub issue for a Fix later SHALL happen only when the user asks for it, after the follow-up is saved. When GitHub refuses, the follow-up SHALL stay without a link and the answer SHALL carry the reason. A follow-up that already has a link SHALL refuse a second issue.

#### Scenario: GitHub refuses
- **WHEN** a message is flagged with a GitHub issue and the GitHub CLI fails
- **THEN** the flag and its follow-up exist, there is no link, and the reason is returned

#### Scenario: Retry
- **WHEN** the issue is asked for again and GitHub accepts
- **THEN** the same follow-up gets the link

#### Scenario: Second issue
- **WHEN** a follow-up with a link asks for another issue
- **THEN** the request is refused as a conflict

## REMOVED Requirements

### Requirement: Flag a checkpoint
**Reason**: A note has no length limit in the shared dialog.
**Migration**: See "Flag a checkpoint row".

### Requirement: Write an issue from a message
**Reason**: The follow-up is saved first, so nothing the user typed is lost when GitHub refuses.
**Migration**: See "A GitHub issue comes after the follow-up".
