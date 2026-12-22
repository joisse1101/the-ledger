# session-notes Specification

## Purpose

TBD - created by archiving change flag-a-message. Update Purpose after archive.

## Requirements

### Requirement: Manual notes
The Ledger SHALL let the user, from this PC only, save a note of type Log, Issue or Thought with text, an optional session, an optional existing issue, an optional next action and an optional remind-me day. Only the text is required; an empty text SHALL be refused. A reminder day in the past SHALL be refused. A note SHALL never be summarised or changed by the Ledger, and SHALL be shown apart from checkpoints the Ledger wrote.

#### Scenario: Quick Thought
- **WHEN** only a text is sent
- **THEN** a Thought is saved with no session, issue or reminder

#### Scenario: Empty text
- **WHEN** a note with empty text is sent
- **THEN** the request is refused as invalid and nothing is saved

#### Scenario: Past reminder
- **WHEN** a reminder day before today is sent
- **THEN** the request is refused as invalid and nothing is saved

#### Scenario: Unknown session or issue
- **WHEN** a note names a session or issue that does not exist
- **THEN** the request is refused as not found

### Requirement: An Issue note is an issue
A note of type Issue SHALL need a repo and SHALL create an Open issue marked as added by the user, with no session, its next action kept with it. It SHALL appear under Issues with no evidence yet.

#### Scenario: Issue note
- **WHEN** a note of type Issue is saved with a repo
- **THEN** an Open issue added by the user exists in that repo

#### Scenario: No repo
- **WHEN** a note of type Issue is sent with no repo
- **THEN** the request is refused as invalid and nothing is saved

### Requirement: Notes in the Timeline and in an issue's trace
Notes SHALL be placed inside the Timeline bands among the sessions, in time order. A note tied to a session SHALL also show in that session's checkpoint history, and a note tagged to an issue SHALL join that issue's trace in time order. Each SHALL be labelled as a note by the user with its type, and its next action SHALL show on a tinted bar under its text.

#### Scenario: Session history
- **WHEN** a note is tied to a session
- **THEN** that session's checkpoint history lists it, marked as a note by the user

#### Scenario: Issue trace
- **WHEN** a note is tagged to an issue
- **THEN** the issue's trace lists it with its next action

### Requirement: Reminders
A note with a remind-me day SHALL become due on that day. A due reminder SHALL be listed until the user marks it Done or snoozes it for one hour or until tomorrow at 08:00. Done SHALL clear it everywhere. Undoing a just-saved note SHALL remove it.

#### Scenario: Due today
- **WHEN** a reminder's day arrives
- **THEN** the due reminders list returns it

#### Scenario: Snooze
- **WHEN** a due reminder is snoozed for one hour
- **THEN** it leaves the due list and returns after that hour

#### Scenario: Done
- **WHEN** a due reminder is marked Done
- **THEN** it never returns to the due list
