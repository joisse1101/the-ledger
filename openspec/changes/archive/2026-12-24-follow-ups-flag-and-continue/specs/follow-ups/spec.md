# Spec Delta

## ADDED Requirements

### Requirement: Every follow-up that is not Done has a prompt to continue it
A follow-up that is not Done SHALL offer a short prompt for a new session that names the file to read first and the follow-up as "(Ledger follow-up FU-<n>)", except a handover whose note has no saved file, which SHALL say so. A Fix later SHALL start with what to fix, and a Bookmark with the bookmarked point. The prompt SHALL name the file alone when the session's folder exists, and give its full path when it does not.

#### Scenario: Handover
- **WHEN** the prompt of handover FU-14 is asked for
- **THEN** it says to continue the work in its handover file, to read it first, and names FU-14

#### Scenario: Fix later
- **WHEN** the prompt of Fix later FU-12 is asked for
- **THEN** it starts with the note's text, names the GitHub issue when there is one, the file to read and FU-12

#### Scenario: No file could be written
- **WHEN** a Fix later or a Bookmark is continued and the project's memory folder cannot be written
- **THEN** the prompt holds the note and the flagged text itself, and still names the follow-up

### Requirement: Continuing writes a note file for a Fix later or a Bookmark
When the user asks for the prompt of a Fix later or a Bookmark, the Ledger SHALL save a short file in the project's Claude Code memory folder with the title, the note, the flagged text, where it was flagged and the GitHub link. Asking again SHALL update the same file. Flagging alone SHALL write no file. The memory index SHALL NOT list these files.

#### Scenario: First time
- **WHEN** Continue is pressed on a Fix later
- **THEN** one file with its details exists in the project's memory folder

#### Scenario: Second time
- **WHEN** Continue is pressed again after the note was edited
- **THEN** the same file holds the new note and there is no second file

#### Scenario: Another device
- **WHEN** another device asks for a prompt
- **THEN** the answer is 403 and no file is written

### Requirement: A handover can name where the work stopped
Handing over from a message or a checkpoint SHALL hand over the whole session, keep that point and the user's note on the handover's follow-up, and give both to the run that writes the note. The point SHALL show as flagged.

#### Scenario: From a message
- **WHEN** an Ended session is handed over from one of its messages with a note
- **THEN** one Handover follow-up names that message and holds the user's note, and the message shows as flagged

#### Scenario: The run fails
- **WHEN** the handover cannot be written
- **THEN** no follow-up is made and the message is not flagged
