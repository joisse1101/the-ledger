# Spec Delta

## MODIFIED Requirements

### Requirement: Issue status chips
The Issues view SHALL show a Status row of chips instead of the session Status row: All, Waiting, Picked up and Done, each with its count. All SHALL count every follow-up including those that are Done. Below the list a legend SHALL explain the three statuses.

#### Scenario: Counts
- **WHEN** the list holds 3 Waiting, 1 Picked up and 4 Done follow-ups
- **THEN** All shows 8 and each chip shows its own number

#### Scenario: Legend
- **WHEN** the user opens the Issues view
- **THEN** the legend lists Waiting, Picked up and Done with their meanings

### Requirement: Issues view lists flagged issues
The Issues view SHALL list every follow-up under the shared Filters bar (Range and Project) and the status chips, with its kind, status, project, where it was flagged and the session that continues it. Selecting one SHALL show its steps. Mark done SHALL close it, Reopen SHALL set it back to Waiting, and a link SHALL offer Undo link. The header's count SHALL count follow-ups that are Waiting.

#### Scenario: Nothing under a chip
- **WHEN** no follow-up is Picked up and that chip is chosen
- **THEN** the view says none has that status

#### Scenario: Per-issue actions
- **WHEN** a follow-up is not Done
- **THEN** its row offers Mark done, and Write an issue while a Fix later has no GitHub link

#### Scenario: Reopen
- **WHEN** the user presses Reopen on a Done follow-up
- **THEN** it is Waiting and its steps show Reopened

### Requirement: A handover issue shows its states
A handover's view SHALL show, by its state: Waiting (Copy resume prompt, Copy resume command, Open session card, Link a live session, Mark done); Done with the session that continues it and Undo link; Done by the user with Undo; a deleted session (links and both Copy actions disabled with the reason, text kept); and a folder gone (Copy resume command disabled with "Folder no longer exists", Copy resume prompt still on).

#### Scenario: Same session
- **WHEN** the session that wrote the handover got a new message
- **THEN** the view is Done and names that same session

#### Scenario: Resolved
- **WHEN** the handover is Done
- **THEN** no resume action is shown, and Reopen is

#### Scenario: Waiting
- **WHEN** the handover is Waiting
- **THEN** the resume actions are shown

### Requirement: The session card lists messages with a flag on each
The session detail card SHALL have a Messages section listing the session's messages in order, a page at a time, each with its role, time and text, and a header tag "N flagged messages" when any are flagged. Each message SHALL have one flag button named for its message. On a pointing device the flag SHALL show while the pointer is on the message or the keyboard focus is inside it; on a touch screen it SHALL always show. A flagged message SHALL show a filled flag that stays visible, with a chip of its kind and status. Pressing a filled flag SHALL open a small panel with the follow-up and Mark done. A remote device SHALL see the flags but have no way to change them.

#### Scenario: Hover shows the flag
- **WHEN** the pointer rests on an unflagged message
- **THEN** its flag button appears with the tooltip "Flag this message"

#### Scenario: Keyboard
- **WHEN** keyboard focus moves into a message
- **THEN** its flag button shows and can be pressed with the keyboard

#### Scenario: Flagged with no issue
- **WHEN** a message was flagged with Copy a prompt or Just bookmark
- **THEN** it shows a filled flag and the chip "Bookmark · Waiting"

#### Scenario: Remove flag
- **WHEN** the user presses a filled flag and then Mark done
- **THEN** the follow-up is Done and the flag stays filled

### Requirement: Flag a message dialog
The flag on a message SHALL open the Flag an issue dialog with the message's role, time, session and excerpt shown, the Tag, "What did you notice?" and "Points to" fields, and a Next step of Copy a prompt, Write an issue or Just bookmark. The primary button SHALL be disabled until a step is chosen and then read Copy prompt, Create issue or Save bookmark. Nothing SHALL be saved before the primary button. When creating the issue fails, the dialog SHALL stay open with what was typed and say "Couldn't create the issue. The message is not flagged and nothing was saved."

#### Scenario: Bookmark
- **WHEN** the user chooses Just bookmark and presses Save bookmark
- **THEN** the dialog closes, the message shows a filled flag and a Waiting bookmark exists

#### Scenario: Create fails
- **WHEN** Create issue fails
- **THEN** the dialog stays open with the note and title kept and the message stays unflagged

#### Scenario: Cancel
- **WHEN** the user presses Cancel
- **THEN** no flag is kept

### Requirement: Checkpoint history flags
Every row of a card's checkpoint history SHALL have a flag button at its right end. Pressing it SHALL open a box under the row to choose Fix later or Bookmark, with an optional note of 140 characters, a count that turns into a message past the limit and a disabled Flag checkpoint button. A flagged row SHALL show a filled flag, "Flagged" with the time, the note, its follow-up's kind and status, Edit note and Mark done. A Flagged only toggle SHALL keep only flagged rows and say how many are shown. A card with flagged checkpoints SHALL show a tag "N flagged".

#### Scenario: Flag with no note
- **WHEN** the user presses the flag, leaves the note empty and saves
- **THEN** the row shows as flagged with no note

#### Scenario: Unflag evidence
- **WHEN** the user presses Mark done on a flagged row
- **THEN** its follow-up is Done and the row stays flagged

#### Scenario: Flagged only
- **WHEN** Flagged only is on and 2 of 9 rows are flagged
- **THEN** two rows show and the header says "Showing 2 of 9"

### Requirement: Evidence in the Issues view
A follow-up in the Issues view SHALL list the flags it came from, oldest first, each with the session, kind and time, the note, and Open checkpoint or Open message. Open message SHALL open the session card at that message and SHALL be disabled with the words "Session deleted" when the session is gone.

#### Scenario: Open message
- **WHEN** the user presses Open message on a flag of a session that exists
- **THEN** the session card opens with that message in view

#### Scenario: Deleted session
- **WHEN** the flag belongs to a deleted session
- **THEN** its text shows and Open message is disabled

#### Scenario: Older issue with several flags
- **WHEN** the follow-up comes from an issue that had three flags
- **THEN** all three are listed

### Requirement: Add a note
The Timeline SHALL have a quick note field and an Add note button, and each card and the session card SHALL have an Add note button. Enter in the quick field SHALL save a Thought, or a note of the chosen type, and a line SHALL confirm it with Add details and Undo. The full form SHALL have Type (Log or Thought), text, optional session, next action and remind-me (Tomorrow, Next Monday or a date). Saving an empty text or a past reminder day SHALL show a message under the field and save nothing, keeping the other fields. A saved note SHALL show a toast saying what was saved and Show in Timeline. A note SHALL show as a dashed card marked "Note by you" with its type and time, with its next action on a tinted bar under its text, and an Edit button on this PC. Notes SHALL sit inside the Timeline bands (Now, Since you left and the day bands), mixed with the session cards in time order, newest first; a note tied to a session in Now goes in Now, any other note newer than the last visit goes in Since you left, and the rest go in the band of their day. Notes SHALL be hidden while a Status filter or Flagged only is on. Reminders due today SHALL show once, as a Due today card at the top of the Timeline with Done, Snooze 1 hour and Snooze to tomorrow.

#### Scenario: Quick note
- **WHEN** the user types a line in the quick field and presses Enter
- **THEN** a Thought is saved, the field empties and a line offers Add details and Undo

#### Scenario: Empty Enter
- **WHEN** the user presses Enter on an empty quick note
- **THEN** nothing is saved and a message says so

#### Scenario: Due today
- **WHEN** a note's reminder day is today
- **THEN** a Due today card shows at the top until the user presses Done or Snooze

## REMOVED Requirements

### Requirement: Tag to an issue picker
**Reason**: One flag makes one follow-up, so there is nothing to tag a flag to.
**Migration**: Flags tagged before the upgrade stay together on one follow-up.
