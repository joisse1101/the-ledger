# session-notes Specification

## Purpose

TBD - created by archiving change flag-a-message. Update Purpose after archive.

## Requirements

### Requirement: Manual notes
The Ledger SHALL let the user, from this PC only, save a note of type Log or Thought with text, an optional session, an optional next action and an optional remind-me day. Only the text is required; an empty text SHALL be refused. A reminder day in the past SHALL be refused. A note SHALL never be summarised or changed by the Ledger, and SHALL be shown apart from checkpoints the Ledger wrote.

#### Scenario: Quick Thought
- **WHEN** only a text is sent
- **THEN** a Thought is saved with no session or reminder

#### Scenario: Empty text
- **WHEN** a note with empty text is sent
- **THEN** the request is refused as invalid and nothing is saved

#### Scenario: Past reminder
- **WHEN** a reminder day before today is sent
- **THEN** the request is refused as invalid and nothing is saved

#### Scenario: Unknown session or issue
- **WHEN** a note names a session that does not exist
- **THEN** the request is refused as not found

#### Scenario: Old type
- **WHEN** a note of type Issue is sent
- **THEN** the request is refused as invalid and nothing is saved

### Requirement: Notes in the Timeline and on a follow-up
Notes SHALL be placed inside the Timeline bands among the sessions, in time order. A note tied to a session SHALL also show in that session's checkpoint history. A note that was tagged to an issue before the upgrade SHALL stay readable on its follow-up. Each SHALL be labelled as a note by the user with its type, and its next action SHALL show on a tinted bar under its text.

#### Scenario: Session history
- **WHEN** a note is tied to a session
- **THEN** that session's checkpoint history lists it, marked as a note by the user

#### Scenario: Issue trace
- **WHEN** a note was tagged to an issue before the upgrade
- **THEN** the follow-up of that issue lists it with its next action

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
