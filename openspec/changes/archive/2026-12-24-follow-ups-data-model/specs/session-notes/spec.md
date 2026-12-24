# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: Notes in the Timeline and in an issue's trace`
- TO: `### Requirement: Notes in the Timeline and on a follow-up`

## MODIFIED Requirements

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

## REMOVED Requirements

### Requirement: An Issue note is an issue
**Reason**: "Issue" now means only a GitHub issue. A note that needs action is flagged instead.
**Migration**: The upgrade turns an Issue note into a Thought with a Fix later follow-up.
