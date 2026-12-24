# Spec Delta

## MODIFIED Requirements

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
- **WHEN** a message is flagged with Copy a prompt
- **THEN** a Waiting Bookmark follow-up exists and the drafted prompt names the message, its role and its time

#### Scenario: Already flagged
- **WHEN** a flagged message is flagged again
- **THEN** the request is refused as a conflict and nothing changes

#### Scenario: Remote device
- **WHEN** a request from another device flags a message
- **THEN** the answer is 403 and nothing is stored

### Requirement: Write an issue from a message
Write an issue from a message SHALL create the GitHub issue in the chosen repo first, and SHALL save the flag and its Fix later follow-up, with the GitHub link, only when that succeeds. When the GitHub issue cannot be created, nothing SHALL be saved and the message SHALL stay unflagged.

#### Scenario: Created
- **WHEN** the GitHub issue is created
- **THEN** a Waiting Fix later follow-up with its link exists and the message is flagged

#### Scenario: Creation fails
- **WHEN** the GitHub CLI fails
- **THEN** the answer is a conflict, no follow-up and no flag exist, and the user's note and title can be sent again

### Requirement: Flags survive the session
A message flag SHALL NOT be deleted when its session is deleted. A flagged message of a deleted session SHALL stay on its follow-up with its saved text, marked as of a deleted session, and its Open message action SHALL be unavailable.

#### Scenario: Session deleted
- **WHEN** a session with a flagged message is deleted
- **THEN** the flag and its text remain and the follow-up says the session is deleted

### Requirement: Flag a checkpoint
The Ledger SHALL let the user flag any row of a session's checkpoint history (a checkpoint, a note written by the session, or the Started row), as Fix later or Bookmark, with an optional note of at most 140 characters, from this PC only. A longer note SHALL be refused. A flag SHALL keep the row's time and text so that it survives the session's deletion, like a message flag. A row can carry one flag.

#### Scenario: Flag with no note
- **WHEN** a checkpoint is flagged with an empty note
- **THEN** the flag and its Waiting follow-up are saved

#### Scenario: Note too long
- **WHEN** a note of 141 characters is sent
- **THEN** the request is refused as invalid and nothing is saved

## REMOVED Requirements

### Requirement: Remove a message flag
**Reason**: A flag records that the point was flagged. The user marks its follow-up done instead.
**Migration**: Mark the follow-up done; it can be reopened.

### Requirement: Unflag a checkpoint
**Reason**: Same as for a message.
**Migration**: Mark the follow-up done; it can be reopened.

### Requirement: Tag a flag to an existing issue
**Reason**: One flag makes one follow-up, which is easier to follow.
**Migration**: Flags tagged before the upgrade stay together on one follow-up.

### Requirement: Issues list their evidence
**Reason**: Follow-ups replace issues.
**Migration**: A follow-up lists the flags it came from, as "The upgrade loses nothing" in follow-ups says.
