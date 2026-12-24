# Spec Delta

## ADDED Requirements

### Requirement: The Ledger suggests a likely continuation
For a Waiting handover the Ledger SHALL suggest at most one session: one of the same project that started after the handover and edited a file that the handed-over session also edited. With several, it SHALL be the one that shares the most files, then the one that started first. The suggestion SHALL carry its reason, with a shared file's name. The Ledger's own runs and helper sessions SHALL never be suggested.

#### Scenario: Same file
- **WHEN** a session of the same project started after the handover and edited `backup_history.py`, as the first one did
- **THEN** it is suggested, and the reason names `backup_history.py`

#### Scenario: Other project
- **WHEN** a session of another project edited a file with the same path
- **THEN** nothing is suggested

#### Scenario: Started before
- **WHEN** the other session started before the handover
- **THEN** it is not suggested

#### Scenario: Other kinds
- **WHEN** a Fix later is Waiting
- **THEN** nothing is suggested for it

### Requirement: A suggestion is linked only by the user
A suggestion SHALL change nothing by itself. The follow-up SHALL stay Waiting until the user answers yes, or marks it done while the suggestion shows, which SHALL also link the suggested session. The page SHALL say so before the click. One Undo SHALL take back both.

#### Scenario: Yes
- **WHEN** the user presses `Yes, link it`
- **THEN** the handover is Done and names that session as linked by the user

#### Scenario: Mark done with a suggestion
- **WHEN** the user marks a handover done while a suggestion shows
- **THEN** it is Done and linked to that session, and one Undo makes it Waiting with the suggestion again

#### Scenario: Suggestion changed meanwhile
- **WHEN** the suggested session is no longer the one the page showed
- **THEN** the request is refused as a conflict and nothing is linked

### Requirement: A refused suggestion does not come back
After `No, keep waiting` the Ledger SHALL NOT suggest that session for that follow-up again, unless the user undoes the no. Another session SHALL still be suggested later when it matches.

#### Scenario: No
- **WHEN** the user answers no and the Ledger refreshes
- **THEN** the follow-up is Waiting and that session is not suggested

#### Scenario: Undo the no
- **WHEN** the user undoes it
- **THEN** the same session is suggested again

#### Scenario: Next match
- **WHEN** another session edits the same file after a no
- **THEN** that other session is suggested
