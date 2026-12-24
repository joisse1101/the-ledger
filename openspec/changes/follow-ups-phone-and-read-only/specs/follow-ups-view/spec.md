# Spec Delta

## ADDED Requirements

### Requirement: Follow-ups works on a phone
On a narrow screen the Follow-ups view SHALL show the list, trail, Continue dialog, session picker and checklist in one column, with the same content, states and actions as on a wide screen. The view switch SHALL NOT show there. Nothing SHALL need sideways scrolling at 320 px, and every control SHALL be easy to hit by touch.

#### Scenario: List on a phone
- **WHEN** Follow-ups is opened at 390 px wide on the PC the Ledger runs on
- **THEN** the list shows in one column with every action

#### Scenario: Smallest phone
- **WHEN** a trail with a long title is opened at 320 px wide
- **THEN** the title wraps and the page has no sideways scrolling

#### Scenario: Link to a session
- **WHEN** a trail is shown on a narrow screen
- **THEN** its session names are text, with "Open this on a wider screen to see the session."

### Requirement: Live links to Follow-ups on a phone
On a narrow screen the Live page SHALL show a Follow-ups row with the number that are Waiting, which opens the Follow-ups view.

#### Scenario: Seven waiting
- **WHEN** seven follow-ups are Waiting and Live is opened on a phone
- **THEN** the row says "7 waiting" and opens the list

#### Scenario: None waiting
- **WHEN** no follow-up is Waiting
- **THEN** the row shows and says so

### Requirement: Follow-ups is read only on another device
On a device other than the PC the Ledger runs on, the Follow-ups view SHALL say at the top that it is read only and where to act. Continue, `I continued this in…`, Mark done and Reopen SHALL be off on the list with "Only on the PC the Ledger runs on." as text, and the trail SHALL show one line that says so in place of its actions. Suggestions, the banner and the checklist SHALL NOT show there.

#### Scenario: Phone in Remote mode
- **WHEN** a signed-in phone opens Follow-ups
- **THEN** the list can be read and filtered, and each action is off with the reason

#### Scenario: Trail on another device
- **WHEN** that phone opens a trail
- **THEN** it shows no action except Read handover, and says that only the PC can act on it

#### Scenario: Request sent anyway
- **WHEN** that phone sends a change directly
- **THEN** the server refuses it with 403 and nothing changes

#### Scenario: Narrow window on the PC
- **WHEN** the PC's own browser is narrowed to 390 px
- **THEN** the actions stay on

### Requirement: The trail and the note can be read on another device
On another device a title SHALL open its trail, and a handover's trail SHALL offer Read handover, which shows the note with its time and file name, and a way back.

#### Scenario: Read the note
- **WHEN** a phone opens a handover's trail and presses Read handover
- **THEN** the note shows, and nothing changes
