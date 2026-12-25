# Spec Delta

## MODIFIED Requirements

### Requirement: Every follow-up that is not Done has a prompt to continue it
A follow-up that is not Done SHALL offer a short prompt for a new session that names the file to read first and the follow-up as "(Ledger follow-up FU-<n>)", except a handover whose note has no saved file, which SHALL say so. A Fix later SHALL start with what to fix, and a Bookmark with the bookmarked point. The prompt SHALL name the file alone when the session's folder exists, and give its full path when it does not.

#### Scenario: Handover
- **WHEN** the prompt of handover FU-14 is asked for
- **THEN** it says to continue the work in its handover file, to read it first, and names FU-14

#### Scenario: Fix later
- **WHEN** the prompt of Fix later FU-12 is asked for
- **THEN** it starts with the note's text, names every linked issue when there are any, the file to read and FU-12

#### Scenario: No file could be written
- **WHEN** a Fix later or a Bookmark is continued and the project's memory folder cannot be written
- **THEN** the prompt holds the note and the flagged text itself, and still names the follow-up

### Requirement: Continuing writes a note file for a Fix later or a Bookmark
When the user asks for the prompt of a Fix later or a Bookmark, the Ledger SHALL save a short file in the project's Claude Code memory folder with the title, the note, the flagged text, where it was flagged and every linked issue. Asking again SHALL update the same file. Flagging alone SHALL write no file. The memory index SHALL NOT list these files.

#### Scenario: First time
- **WHEN** Continue is pressed on a Fix later
- **THEN** one file with its details exists in the project's memory folder

#### Scenario: Second time
- **WHEN** Continue is pressed again after the note was edited
- **THEN** the same file holds the new note and there is no second file

#### Scenario: Issue linked since
- **WHEN** Continue is pressed again after a second issue was linked
- **THEN** the same file names both issues

#### Scenario: Another device
- **WHEN** another device asks for a prompt
- **THEN** the answer is 403 and no file is written

## ADDED Requirements

### Requirement: The Continue prompt names every linked issue
The Continue prompt of a Fix later, a Bookmark and a Handover SHALL list every linked issue, each on its own line with GitHub or GitLab, the repo with the number, and the full link. The list SHALL never be shortened. It SHALL NOT hold issue titles, because other people write them. Without linked issues the prompt SHALL hold nothing about issues. However many issues are linked, a session started with the prompt SHALL be found as the one that continues the follow-up.

#### Scenario: Handover with two issues
- **WHEN** the prompt of a handover with a GitHub and a self-hosted GitLab issue is asked for
- **THEN** it lists both with their links, the GitLab one with its server

#### Scenario: Long note
- **WHEN** a Fix later has a long note and ten linked issues
- **THEN** the note is cut and all ten issues are listed

#### Scenario: Checked issue
- **WHEN** a linked issue has a title from a check
- **THEN** the prompt does not hold that title

#### Scenario: Picked up
- **WHEN** a new session starts with a prompt that lists two issues, or fifty
- **THEN** the follow-up is found and picked up as before
