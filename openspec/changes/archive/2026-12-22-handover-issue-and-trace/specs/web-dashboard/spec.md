## MODIFIED Requirements

### Requirement: Issues view lists flagged issues
The Issues view SHALL list flagged issues under the shared Filters bar (Range and Project) and the issue status chips, with status, repo, where each was found and the sessions that carry it. Selecting one SHALL show a trace of where it was flagged and what happened since; for a handover issue the trace SHALL be the issue's events, with "Now in" while it is Resumed and "Last carrier" when it is Handed over again or Resolved. Mark resolved SHALL close an issue, and Reopen SHALL put a resolved issue back to its earlier status. The header's Issues count SHALL count issues that are not resolved. The view SHALL NOT filter issues by the status of the session they were found in.

#### Scenario: Nothing under a chip
- **WHEN** no issue is Resumed and the Resumed chip is chosen
- **THEN** the view says no issue has that status

#### Scenario: Per-issue actions
- **WHEN** an issue is not resolved
- **THEN** its row offers Write an issue (only until it is filed) and Mark resolved

#### Scenario: Reopen
- **WHEN** the user presses Reopen on a resolved issue
- **THEN** it returns to its earlier status and the trace shows Reopened

## ADDED Requirements

### Requirement: A handover issue shows its states
A handover issue's view SHALL show, as the HandoverIssue board draws them: not resumed yet (Copy resume prompt, Copy resume command, Open session card, Link a live session, Mark resolved); Resumed with the carrier live (its real status, not Handed over); Resumed with the carrier ended and the resolve hint (with Write handover again); Handed over again with two Handover items; a session deleted (links and both Copy actions disabled with the reason, text kept); Resolved with Reopen and no resume actions; Resumed in the same session (the same session id, Working); and a folder gone (Copy resume command disabled with "Folder no longer exists", Copy resume prompt still on).

#### Scenario: Same session
- **WHEN** the carrier is the session that wrote the handover
- **THEN** the Now in line names that session, shows Working while its turn runs, and "For tools" shows the same session id as the handover

#### Scenario: Resolved
- **WHEN** the issue is Resolved
- **THEN** no resume action is shown and Reopen is

### Requirement: Handover evidence reads the handover
A Handover evidence item SHALL show its session, when it was written and its file name, and SHALL offer Read handover (not a link to the issue itself). On a deleted session it SHALL keep its text and Read handover SHALL be unavailable.

#### Scenario: Read handover
- **WHEN** the user presses Read handover on a Handover item of a live session
- **THEN** the handover text opens

### Requirement: The For tools panel
The handover issue view SHALL show a "For tools" panel marked proposed with the issue, its status, the current session and the events as text, a Copy as text button with the Copied pattern, and the name of the MCP tool `get_issue_trace`.

#### Scenario: Copy as text
- **WHEN** the user presses Copy as text
- **THEN** the text is copied, the button shows Copied with a check icon and an inline status, and no toast appears

### Requirement: Link a live session
Link a live session SHALL open a dialog listing the live sessions with their project and status, with Cancel and Link session. When the server answers that the session was not found the dialog SHALL say "Session not found. It may have ended or been deleted. Pick another one." with Cancel and Try again. A hand link SHALL show "Linked by hand" in the trace with a Remove link action.

#### Scenario: Not found
- **WHEN** the chosen session was deleted meanwhile
- **THEN** the dialog shows the not-found message and Try again

### Requirement: Copy resume prompt
Wherever a handover exists (the Timeline card, the session card, a handed-over row of the All sessions list and the handover issue) a Copy resume prompt button SHALL copy the handover's resume prompt, and the button SHALL show Copied with a check icon and an inline status "Resume prompt copied. Paste it into Claude Code." and no toast. It SHALL be absent where no handover exists and disabled with its reason where it cannot work.

#### Scenario: Copied
- **WHEN** the user presses Copy resume prompt
- **THEN** the prompt is on the clipboard and the status line reads "Resume prompt copied. Paste it into Claude Code."

#### Scenario: No handover
- **WHEN** a session has no handover
- **THEN** no Copy resume prompt is shown

### Requirement: Handover issue lines on cards and in the confirmation
A handed-over card SHALL show its issue line (the issue title, its status and where it was resumed) and, after a handover is written, "Handover written. Issue created: <title>". When the issue failed the card SHALL say "Handover written. The issue could not be created. The handover still stands." with Read handover and Retry creating the issue. The Write handover confirmation SHALL carry the line "It also creates an issue to track resuming." A session that carries an issue SHALL show the chip "Resumes: <issue title>".

#### Scenario: Issue failed
- **WHEN** the handover was saved and its issue could not be created
- **THEN** the card shows the issue-failed line, Read handover and Retry creating the issue

#### Scenario: Carrier chip
- **WHEN** a new session carries a handover issue
- **THEN** its card shows "Resumes: Resume: <title>"
