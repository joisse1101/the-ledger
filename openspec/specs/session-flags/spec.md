# session-flags Specification

## Purpose

TBD - created by archiving change flag-a-message. Update Purpose after archive.

## Requirements

### Requirement: A session's messages can be read
The API SHALL return a session's messages in transcript order, a page at a time, each with its role, kind (text or tool result), time, text and whether a flag is on it. A message SHALL keep the same place while the transcript only grows. A session whose transcript is gone SHALL be answered as not found.

#### Scenario: First page
- **WHEN** the messages of a session with 142 messages are read with a limit of 100
- **THEN** the first 100 come back in order and the answer says more follow

#### Scenario: Flag state on a message
- **WHEN** a message is flagged and its page is read
- **THEN** that message carries its flag and its follow-up's number, kind and status

#### Scenario: Transcript gone
- **WHEN** the messages of a deleted session are read
- **THEN** the answer is not found

### Requirement: Flag a message
The Ledger SHALL let the user flag one message of a session, once, from this PC only, as Fix later or Bookmark. A flag SHALL keep the message's role, kind, time, a capped text excerpt and an optional note, so that it still reads after the transcript is gone. The excerpt SHALL be read by the server from the transcript, never taken from the request. Flagging a message that is already flagged SHALL be refused.

#### Scenario: Bookmark
- **WHEN** a message is flagged as a bookmark
- **THEN** a flag exists on it with a Waiting Bookmark follow-up

#### Scenario: Copy a prompt
- **WHEN** the user presses Continue on a bookmarked message and copies the prompt
- **THEN** the prompt names the message's text, its session and its time

#### Scenario: Already flagged
- **WHEN** a flagged message is flagged again
- **THEN** the request is refused as a conflict and nothing changes

#### Scenario: Remote device
- **WHEN** a request from another device flags a message
- **THEN** the answer is 403 and nothing is stored

### Requirement: Flags survive the session
A message flag SHALL NOT be deleted when its session is deleted. A flagged message of a deleted session SHALL stay on its follow-up with its saved text, marked as of a deleted session, and its Open message action SHALL be unavailable.

#### Scenario: Session deleted
- **WHEN** a session with a flagged message is deleted
- **THEN** the flag and its text remain and the follow-up says the session is deleted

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
Creating a GitHub issue for a Fix later SHALL happen only when the user asks for it, after the follow-up is saved. The created issue SHALL join the follow-up's linked issues. When GitHub refuses, the follow-up SHALL stay without that issue and the answer SHALL carry the reason. A follow-up that already has linked issues SHALL accept another one.

#### Scenario: GitHub refuses
- **WHEN** a message is flagged with a GitHub issue and the GitHub CLI fails
- **THEN** the flag and its follow-up exist, there is no link, and the reason is returned

#### Scenario: Retry
- **WHEN** the issue is asked for again and GitHub accepts
- **THEN** the same follow-up gets the link

#### Scenario: Second issue
- **WHEN** a follow-up with a linked issue asks for a GitHub issue and GitHub accepts
- **THEN** the follow-up has both issues

### Requirement: A flag can be saved with linked issues
Flagging a session, a message, a checkpoint or a note as Fix later or Bookmark SHALL accept existing issues to link, saved together with the flag and its follow-up. When one of them is not valid or is given twice, nothing SHALL be saved and the answer SHALL carry the reason. A Fix later SHALL be able to have linked issues and a new GitHub issue at once, with the new one last in the list.

#### Scenario: Bookmark with two issues
- **WHEN** a message is flagged as a bookmark with a GitHub and a GitLab issue
- **THEN** its follow-up has both

#### Scenario: One is not valid
- **WHEN** a note is flagged with a link to a pull request
- **THEN** the request is refused with the reason, and there is no flag and no follow-up

#### Scenario: Linked and created
- **WHEN** a session is flagged as Fix later with one linked issue and a new GitHub issue
- **THEN** its follow-up has the linked issue and then the created one

#### Scenario: GitHub refuses the new issue
- **WHEN** the same is asked for and GitHub does not create the issue
- **THEN** the follow-up is saved with the linked issue, and the answer carries the reason
