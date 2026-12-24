# session-edited-files Specification

## Purpose

Records which files each Claude Code session edited, so that the Ledger can tell when two sessions worked on the same thing.

## Requirements

### Requirement: A session's edited files are recorded
The Ledger SHALL record, for each session, the files its transcript shows were changed with Claude Code's file-editing tools, by the session itself or by its subagents, each file once with the time of its last edit. A tool call that failed or was refused SHALL NOT count. Files changed only by a shell command are not seen.

#### Scenario: Session and subagent edits
- **WHEN** a session edits one file and its subagent edits another
- **THEN** both files are recorded for the session

#### Scenario: Refused edit
- **WHEN** the user denies an edit
- **THEN** that file is not recorded

#### Scenario: Only read
- **WHEN** a session only reads a file
- **THEN** the file is not recorded

### Requirement: The same file in a worktree counts as the same file
An edited file SHALL be recorded by its path inside the repo, so that the main checkout and each worktree of the repo give the same path. A file outside the repo, and files in Claude Code's own folders, SHALL NOT be recorded.

#### Scenario: Worktree
- **WHEN** one session edits a file in the main checkout and another edits it in a worktree
- **THEN** both have the same recorded path

#### Scenario: Handover note
- **WHEN** a session edits a file in the project's memory folder
- **THEN** it is not recorded

### Requirement: Edited files outlive the transcript
Edited files SHALL be kept in the history store after Claude Code deletes the transcript, and SHALL go when the user deletes the session in the Ledger. A session whose transcript was gone before this was recorded SHALL have no edited files.

#### Scenario: Transcript pruned
- **WHEN** a session's transcript is deleted by Claude Code
- **THEN** its edited files are still known

#### Scenario: Session deleted
- **WHEN** the user deletes the session in the Ledger
- **THEN** its edited files are gone
