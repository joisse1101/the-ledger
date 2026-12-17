## REMOVED Requirements

### Requirement: The user can stop the current turn
**Reason**: The redesign has no Stop control (issue 144 acceptance criterion). Interrupting one turn while the session lives on is not offered; a turn ends only when the session is ended with "End session".
**Migration**: Use "End session", then Resume the session to carry on from its saved conversation. The host keeps its internal interrupt, used only as the first step of shutting a session down.

## MODIFIED Requirements

### Requirement: A portal session is plain interactive Claude Code
A portal session SHALL run the same Claude Code the user runs in a terminal, with the user's own account, global settings, skills, agents, rules, plugins and memories. The browser SHALL show it as a conversation and SHALL send the user's messages, slash commands, mode changes and answers to it. The browser SHALL NOT send an interrupt: a turn is stopped only by ending the session.

#### Scenario: Slash command menu works
- **WHEN** the user types `/` in a portal session's message box and sends `/compact` from the list
- **THEN** the session compacts its conversation, as it would in a terminal

#### Scenario: User's global setup is loaded
- **WHEN** a portal session starts
- **THEN** it loads the same global skills, rules and memories a session started in the user's own terminal would

#### Scenario: Terminal resizes with the window
- **WHEN** the browser window showing a conversation is resized
- **THEN** the conversation reflows to the new width with no sideways scrolling

### Requirement: A viewer can end a portal session
Any viewer allowed to open a session SHALL be able to end it, after confirming. The session page SHALL offer a quiet "End session" button in its status row, whatever Claude is doing, and SHALL NOT offer a Stop button. The button SHALL ask "End this session?" with the text "The session closes and Claude does nothing more. You can resume it later." and the buttons Cancel and "End session"; on a phone the question SHALL be a bottom sheet. Ending it SHALL stop Claude Code and every process it started. A session that has exited SHALL stay listed as exited, with when it ended, for at least ten minutes and SHALL no longer accept messages. The page of a session the user ended SHALL stay open and show it as Ended.

#### Scenario: End a session
- **WHEN** a viewer ends a session and confirms
- **THEN** Claude Code and its child processes stop and the session is listed as exited

#### Scenario: Confirm before ending
- **WHEN** a viewer taps "End session" in the status row
- **THEN** "End this session?" appears and nothing stops until the viewer confirms

#### Scenario: Cancel keeps the session running
- **WHEN** a viewer taps "End session" and then Cancel
- **THEN** the session keeps running and its status is unchanged

#### Scenario: End while Claude is working
- **WHEN** Claude is running a long command and a viewer ends the session and confirms
- **THEN** the session closes without waiting for the command and the page shows Ended

#### Scenario: Ending is on a phone
- **WHEN** a viewer on a phone taps "End session"
- **THEN** "End this session?" appears as a bottom sheet

#### Scenario: Claude exits on its own
- **WHEN** a portal session's Claude Code process ends on its own with exit code 0
- **THEN** the session is listed as exited, its page shows Ended, and a Resume bar replaces its message box

### Requirement: A session that dies mid-turn ends cleanly
When a portal session's Claude process ends without being asked to and with an exit code other than 0, including in the middle of a turn, the session SHALL be listed as exited with an error and marked as crashed, its saved conversation up to the last finished message SHALL stay intact, and Resume SHALL be offered for it. The page SHALL show the status Crashed with a warning triangle, the header line "Crashed HH:MM, exit code N", the heading "This session crashed", and the line "It exited with code N while running <tool>. Your files are as Claude left them." The line SHALL read "It exited with code N. Your files are as Claude left them." when no tool call was running. When a tool call was running, the page SHALL offer "Show the last error", which reveals that tool's card in the conversation; when none was running the link SHALL be hidden. The message box SHALL be replaced by a Resume button, not disabled.

#### Scenario: Process killed mid-turn
- **WHEN** the Claude process of a running portal session is killed while a command runs
- **THEN** the session is listed as exited with an error, the view keeps the history so far, and Resume is offered

#### Scenario: Not shown as live afterwards
- **WHEN** the killed process left its live-session record behind
- **THEN** the Live list does not show the session as running

#### Scenario: Crash screen names the tool
- **WHEN** the process exits with code 1 while the command `npm test` runs
- **THEN** the page shows "This session crashed" and "It exited with code 1 while running npm test. Your files are as Claude left them." with "Show the last error" and Resume

#### Scenario: Show the last error
- **WHEN** the user taps "Show the last error"
- **THEN** the card of the tool call that was running is scrolled into view and opened

#### Scenario: Crash with no tool running
- **WHEN** the process exits with code 1 between tool calls
- **THEN** the page shows "It exited with code 1. Your files are as Claude left them." and no "Show the last error" link

#### Scenario: Crash is not shown as a normal end
- **WHEN** a session crashed
- **THEN** the rail, the strip and the status row show "Crashed" with a warning triangle, not "Ended"

### Requirement: The user sends messages from a message box
The view SHALL have a multi-line message box with a Send button while the session is running. Send SHALL deliver the text to the session as the user's next message. A message larger than 100 KB SHALL be refused with a message saying so, and SHALL NOT be sent. While the session is not running, the message box and Send SHALL be replaced, not disabled, by a bar with a Resume button, so no empty box is left on screen.

#### Scenario: Send a message
- **WHEN** the user types "fix the failing test" and taps Send
- **THEN** the session receives the message and it appears in the conversation

#### Scenario: Message too large
- **WHEN** the user pastes 200 KB of text and taps Send
- **THEN** the message is refused with a size message and nothing is sent

#### Scenario: Session ended
- **WHEN** the session has exited
- **THEN** the message box and Send are not on the page and a Resume bar is shown in their place

### Requirement: A listed session can be resumed in the portal
Each exited row, and each running row not run by a portal session, SHALL offer Resume. Resume SHALL resume the session by its id, in the folder the session started in, under the one-process rule. The client SHALL send only the session id. The server SHALL take the folder from the session's recorded history and SHALL refuse a folder that is not a listed project, one of its worktrees, or inside one of them. An ended or crashed session's own page SHALL offer the same Resume in its Resume bar; Resume keeps the same conversation and opens the resumed session. On a wide screen the bar SHALL also offer "Open in Manage Sessions". In the sessions rail an exited row SHALL show a quiet Resume.

#### Scenario: Resume an ended session in its worktree
- **WHEN** the user chooses Resume on an exited session that ran in a listed project's worktree
- **THEN** the session resumes in the portal, with its own id, in that worktree's folder

#### Scenario: Folder is gone
- **WHEN** the session's folder no longer exists
- **THEN** Resume is disabled and the row says the folder is gone

#### Scenario: Folder outside the listed projects refused
- **WHEN** the session's recorded folder is not a listed project, one of its worktrees, or inside one of them
- **THEN** Resume is refused and nothing starts

#### Scenario: Session started in a subfolder
- **WHEN** the session ran in a subfolder of a listed project
- **THEN** Resume starts in that same subfolder, because Claude Code finds a session by its folder

#### Scenario: Limit applies
- **WHEN** as many portal sessions run as the limit allows and the user chooses Resume
- **THEN** the request is refused with the limit message

#### Scenario: Resume from the ended session's page
- **WHEN** the user taps Resume in the bar of an ended session's page
- **THEN** the session resumes under the one-process rule and the page opens it with the earlier conversation intact

#### Scenario: Resume bar on a wide screen
- **WHEN** an ended session's page is shown on a wide screen
- **THEN** the bar reads "This session has ended." with Resume and "Open in Manage Sessions"

#### Scenario: Resume bar on a phone
- **WHEN** an ended session's page is shown on a phone
- **THEN** the bar offers Resume and no "Open in Manage Sessions" link, because that page is not on a phone

#### Scenario: Quiet Resume in the rail
- **WHEN** the rail lists an exited session
- **THEN** its row shows a quiet Resume that resumes it as above

## ADDED Requirements

### Requirement: A session's status is one of five words with distinct dot shapes
The page, the sessions rail, the strip and the phone list SHALL show a session's status as exactly one of Waiting for you, Working, Idle, Ended or Crashed. Each SHALL have its own dot shape, so colour is not the only cue: a filled dot for Waiting for you, a spinning ring for Working, an empty ring for Idle, a square for Ended and a warning triangle for Crashed.

#### Scenario: Each status has its own shape
- **WHEN** sessions in the five statuses are listed
- **THEN** each row shows its word and its own shape, and no two statuses share a shape

#### Scenario: Ended by the user
- **WHEN** the user ended a session at 14:32
- **THEN** its status word is Ended and the page says "You ended it at 14:32."

#### Scenario: Ended normally
- **WHEN** a session's process closed on its own with exit code 0 at 14:32
- **THEN** its header line reads "Ended 14:32, exit code 0" and the page says "Ended at 14:32." and "The conversation is read-only."

### Requirement: The session host records how a session ended
The session host SHALL record `ended_by` for every exited portal session: `user` when a viewer ended it, `crash` when its process ended unasked with an exit code other than 0, and no value for a clean exit with code 0. The record, the status frame and the exit frame SHALL carry it. It SHALL be kept only while the host keeps the exited session.

#### Scenario: Ended by a viewer
- **WHEN** a viewer ends a running session
- **THEN** its record and exit frame carry `ended_by` equal to `user`

#### Scenario: Clean exit
- **WHEN** the process closes on its own with exit code 0
- **THEN** `ended_by` has no value

#### Scenario: A viewer connects after the end
- **WHEN** a viewer opens a session that ended a minute ago
- **THEN** its first status frame already carries `ended_by`, followed by the exit frame

#### Scenario: Forgotten after retention
- **WHEN** an exited session has been purged after its retention time
- **THEN** the session is no longer listed and no `ended_by` is reported for it

### Requirement: The session host records the tool that was running at a crash
When a portal session crashes, the session host SHALL record the tool call that was running, when there was one, as the tool's id, name and a short summary, and SHALL carry it in the session record, the status frame and the exit frame. The host SHALL NOT write the summary or any file content to its logs.

#### Scenario: Crash while a tool runs
- **WHEN** the process exits with code 1 while a Bash tool call runs
- **THEN** the record and exit frame carry `ended_by` equal to `crash` and the running tool's id, name and summary

#### Scenario: Crash between tool calls
- **WHEN** the process exits with code 1 and no tool call is running
- **THEN** the record carries `ended_by` equal to `crash` and no tool

### Requirement: The terminal socket has no interrupt frame
The terminal socket SHALL NOT accept an `interrupt` frame from a viewer. The session host SHALL refuse it as an unknown frame and the session SHALL keep running unchanged.

#### Scenario: Interrupt frame refused
- **WHEN** a viewer sends `{"type": "interrupt"}` to a running session
- **THEN** the host replies with an error frame and the turn and the session are unchanged
