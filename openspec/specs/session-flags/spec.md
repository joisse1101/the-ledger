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
- **THEN** that message carries its flag, and its issue when it has one

#### Scenario: Transcript gone
- **WHEN** the messages of a deleted session are read
- **THEN** the answer is not found

### Requirement: Flag a message
The Ledger SHALL let the user flag one message of a session, once, from this PC only. A flag SHALL keep the message's role, kind, time, a capped text excerpt and an optional note, so that it still reads after the transcript is gone. The excerpt SHALL be read by the server from the transcript, never taken from the request. A flag SHALL end in one of three ways: Write an issue, Copy a prompt or Just bookmark. Copy a prompt and Just bookmark SHALL leave a flag with no issue. Flagging a message that is already flagged SHALL be refused.

#### Scenario: Bookmark
- **WHEN** a message is flagged with Just bookmark
- **THEN** a flag exists on it, no issue is created and it does not appear under Issues

#### Scenario: Copy a prompt
- **WHEN** a message is flagged with Copy a prompt
- **THEN** the flag is kept with no issue and the drafted prompt names the message, its role and its time

#### Scenario: Already flagged
- **WHEN** a flagged message is flagged again
- **THEN** the request is refused as a conflict and nothing changes

#### Scenario: Remote device
- **WHEN** a request from another device flags a message
- **THEN** the answer is 403 and nothing is stored

### Requirement: Write an issue from a message
Write an issue from a message SHALL create the issue in the chosen repo first, and SHALL save the issue, the link to the session and the flag only when that succeeds. The issue SHALL be listed as Filed as issue with the message as its first evidence. When the repo issue cannot be created, nothing SHALL be saved and the message SHALL stay unflagged.

#### Scenario: Created
- **WHEN** the repo issue is created
- **THEN** the issue is saved with its link, the message is flagged and shows an Issue chip

#### Scenario: Creation fails
- **WHEN** the GitHub CLI fails
- **THEN** the answer is a conflict, no issue and no flag exist, and the user's note and title can be sent again

### Requirement: Remove a message flag
The Ledger SHALL let the user remove a message flag. Removing it SHALL take the message out of its issue's evidence and SHALL never delete the issue.

#### Scenario: Remove
- **WHEN** a flag whose message is evidence for an issue is removed
- **THEN** the flag is gone, the issue stays and its evidence no longer lists the message

### Requirement: Flags survive the session
A message flag SHALL not be deleted when its session is deleted. A flagged message of a deleted session SHALL remain as evidence of its issue with its saved text, marked as of a deleted session, and its Open message action SHALL be unavailable.

#### Scenario: Session deleted
- **WHEN** a session with a flagged message is deleted
- **THEN** the flag and its text remain and the evidence reads "session deleted"

### Requirement: Flag a checkpoint
The Ledger SHALL let the user flag any row of a session's checkpoint history (a checkpoint, a note written by the session, or the Started row) with an optional note of at most 140 characters, from this PC only. A longer note SHALL be refused. A flag SHALL keep the row's time and text so that it survives the session's deletion, like a message flag. A row can carry one flag.

#### Scenario: Flag with no note
- **WHEN** a checkpoint is flagged with an empty note
- **THEN** the flag is saved

#### Scenario: Note too long
- **WHEN** a note of 141 characters is sent
- **THEN** the request is refused as invalid and nothing is saved

### Requirement: Unflag a checkpoint
Removing a checkpoint flag SHALL work in one request. When the checkpoint is evidence for an issue, the removal SHALL also take it out of that issue and SHALL never delete the issue.

#### Scenario: Evidence removed with the flag
- **WHEN** the flag of a checkpoint that is evidence is removed
- **THEN** the issue no longer lists it and keeps its other evidence

### Requirement: Tag a flag to an existing issue
A flagged checkpoint or message SHALL be attachable as evidence to one existing issue, including a Resolved one, with an evidence note that starts as the flag note. A flag belongs to one issue at a time; the user can change the issue or remove the flag from it, which keeps the flag. Evidence SHALL only be added to an issue that exists. Raising a new issue from a flag SHALL make the flag that issue's first evidence.

#### Scenario: Tag
- **WHEN** a flagged checkpoint is tagged to an issue with four evidence items
- **THEN** the issue lists five items and the newest is the checkpoint

#### Scenario: Change issue
- **WHEN** a flag attached to issue A is tagged to issue B
- **THEN** it is evidence for B only

#### Scenario: Unknown issue
- **WHEN** a flag is tagged to an issue that does not exist
- **THEN** the request is refused as not found

### Requirement: Issues list their evidence
Each issue SHALL list its evidence, oldest first: for each item its kind (checkpoint or message), the session, the time, who and when flagged it, the note, and whether its session was deleted. Each issue SHALL also report how many evidence items it has.

#### Scenario: Count
- **WHEN** an issue has two flagged checkpoints and one flagged message
- **THEN** it reports three evidence items

#### Scenario: Deleted session
- **WHEN** the session of a flagged message was deleted
- **THEN** the item keeps its text and is marked as of a deleted session
