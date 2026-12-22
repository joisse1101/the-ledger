## ADDED Requirements

### Requirement: The session card lists messages with a flag on each
The session detail card SHALL have a Messages section listing the session's messages in order, a page at a time, each with its role, time and text, and a header tag "N flagged messages" when any are flagged. Each message SHALL have one flag button named for its message. On a pointing device the flag SHALL show while the pointer is on the message or the keyboard focus is inside it; on a touch screen it SHALL always show. A flagged message SHALL show a filled flag that stays visible, with an Issue chip when an issue exists. Pressing a filled flag SHALL open a small panel with Show issue (when an issue exists) and Remove flag. A remote device SHALL see the flags but have no way to change them.

#### Scenario: Hover shows the flag
- **WHEN** the pointer rests on an unflagged message
- **THEN** its flag button appears with the tooltip "Flag this message"

#### Scenario: Keyboard
- **WHEN** keyboard focus moves into a message
- **THEN** its flag button shows and can be pressed with the keyboard

#### Scenario: Flagged with no issue
- **WHEN** a message was flagged with Copy a prompt or Just bookmark
- **THEN** it shows a filled flag and no Issue chip

#### Scenario: Remove flag
- **WHEN** the user presses a filled flag and then Remove flag
- **THEN** the flag empties, the Issue chip goes and the issue stays

### Requirement: Flag a message dialog
The flag on a message SHALL open the Flag an issue dialog with the message's role, time, session and excerpt shown as the evidence, the Tag, "What did you notice?" and "Points to" fields, and a Next step of Copy a prompt, Write an issue or Just bookmark. The primary button SHALL be disabled until a step is chosen and then read Copy prompt, Create issue or Save bookmark. A link "Tag to an existing issue instead" SHALL lead to an issue picker. Nothing SHALL be saved before the primary button. When creating the issue fails, the dialog SHALL stay open with what was typed and say "Couldn't create the issue. The message is not flagged and nothing was saved."

#### Scenario: Bookmark
- **WHEN** the user chooses Just bookmark and presses Save bookmark
- **THEN** the dialog closes, the message shows a filled flag and no issue exists

#### Scenario: Create fails
- **WHEN** Create issue fails
- **THEN** the dialog stays open with the note and title kept and the message stays unflagged

#### Scenario: Cancel
- **WHEN** the user presses Cancel
- **THEN** no flag is kept

### Requirement: Tag to an issue picker
The Tag to an issue picker SHALL list existing issues, including Resolved ones, each with its title, status, repo and evidence count, and SHALL narrow them as the user types. Add as evidence SHALL stay disabled until an issue is chosen and SHALL carry an evidence note that starts as the flag note. With no match, or with no issues at all, the picker SHALL say so and offer Raise a new issue.

#### Scenario: Nothing chosen
- **WHEN** the picker opens
- **THEN** Add as evidence is disabled and says why

#### Scenario: No match
- **WHEN** the search matches no issue
- **THEN** the picker names the search and offers Raise a new issue and Clear search

### Requirement: Checkpoint history flags
Every row of a card's checkpoint history SHALL have a flag button at its right end. Pressing it SHALL open a box under the row for an optional note of 140 characters, with a count that turns into a message past the limit and a disabled Flag checkpoint button. A flagged row SHALL show a filled flag, "Flagged" with the time, the note, and Tag to an issue, Edit note and Remove flag. A Flagged only toggle SHALL keep only flagged rows and say how many are shown. Saving SHALL offer Tag to an issue in a toast for five seconds. Removing a flag SHALL offer Undo, and SHALL first ask for confirmation, with a red button, only when the checkpoint is evidence for an issue. A row attached to an issue SHALL read "Evidence for" with the issue, its status, Change issue and Remove from issue. A card with flagged checkpoints SHALL show a tag "N flagged".

#### Scenario: Flag with no note
- **WHEN** the user presses the flag, leaves the note empty and saves
- **THEN** the row shows as flagged with no note

#### Scenario: Unflag evidence
- **WHEN** the user removes the flag of a checkpoint that is evidence
- **THEN** a confirmation names the issue and the evidence is removed only after the user confirms

#### Scenario: Flagged only
- **WHEN** Flagged only is on and 2 of 9 rows are flagged
- **THEN** two rows show and the header says "Showing 2 of 9"

### Requirement: Evidence in the Issues view
An issue in the Issues view SHALL list its evidence, oldest first, each with the session, kind and time, who and when flagged it, the note, and Open checkpoint or Open message. Open message SHALL open the session card at that message and SHALL be disabled with the words "Session deleted" when the session is gone. An issue with none SHALL say so. Each issue row SHALL show its evidence count, for example "5 evidence items".

#### Scenario: Open message
- **WHEN** the user presses Open message on live evidence
- **THEN** the session card opens with that message in view

#### Scenario: Deleted session
- **WHEN** the evidence belongs to a deleted session
- **THEN** its text shows and Open message is disabled

### Requirement: Add a note
The Timeline SHALL have a quick note field and an Add note button, and each card and the session card SHALL have an Add note button. Enter in the quick field SHALL save a Thought, or a note of the chosen type, and a line SHALL confirm it with Add details and Undo. The full form SHALL have Type, text, optional session, optional issue, next action and remind-me (Tomorrow, Next Monday or a date). Saving an empty text, a past reminder day or an Issue note without a repo SHALL show a message under the field and save nothing, keeping the other fields. A saved note SHALL show a toast saying what was saved and Show in Timeline. A note SHALL show as a dashed card marked "Note by you" with its type and time, with its next action on a tinted bar under its text, and an Edit button on this PC. Notes SHALL sit inside the Timeline bands (Now, Since you left and the day bands), mixed with the session cards in time order, newest first; a note tied to a session in Now goes in Now, any other note newer than the last visit goes in Since you left, and the rest go in the band of their day. Notes SHALL be hidden while a Status filter or Flagged only is on. Reminders due today SHALL show once, as a Due today card at the top of the Timeline with Done, Snooze 1 hour and Snooze to tomorrow.

#### Scenario: Quick note
- **WHEN** the user types a line in the quick field and presses Enter
- **THEN** a Thought is saved, the field empties and a line offers Add details and Undo

#### Scenario: Empty Enter
- **WHEN** the user presses Enter on an empty quick note
- **THEN** nothing is saved and a message says so

#### Scenario: Due today
- **WHEN** a note's reminder day is today
- **THEN** a Due today card shows at the top until the user presses Done or Snooze

### Requirement: The Timeline card shows its flags
A Timeline card SHALL show a tag "N flagged", counting flagged checkpoints and messages, beside its status, and no longer an "issues flagged" line. A card whose latest flag has an issue SHALL show an Issue line; a card with only bookmarked or copied flags SHALL show none. The Flagged only filter SHALL keep sessions with any flag.

#### Scenario: Tag text
- **WHEN** a session has one flagged checkpoint and one bookmarked message
- **THEN** its card tag reads "2 flagged" and shows no issue line
