# browser-terminal Specification

## Purpose

Lets the user start interactive Claude Code sessions from the portal in their listed projects or those projects' worktrees, and see, follow and type into them in the browser as a terminal, on the PC or on a paired device.

## Requirements

### Requirement: Sessions start only in listed projects or their worktrees
The app SHALL offer as start targets only the projects it lists and the worktrees inside those projects' folders. A start request SHALL name a target the server offered and a start mode, never a folder path. The server SHALL resolve the folder from its own current list. A request naming anything else SHALL be refused and start nothing.

#### Scenario: Start in a listed project
- **WHEN** the user picks a listed project and starts a session
- **THEN** a Claude Code session starts with that project's folder as its working directory

#### Scenario: Start in a worktree
- **WHEN** a listed project has a worktree inside one of its recognized worktree folders and the user picks it
- **THEN** the session starts with that worktree's folder as its working directory

#### Scenario: Unknown target refused
- **WHEN** a start request names a target that is not in the server's current list, or carries a folder path
- **THEN** the request is refused and no session starts

#### Scenario: Removed project no longer offered
- **WHEN** a project is deleted from the projects list
- **THEN** it is no longer offered as a start target and a request naming it is refused

#### Scenario: Unknown mode refused
- **WHEN** a start request names a start mode other than new or continue
- **THEN** the request is refused and no session starts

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

### Requirement: Portal sessions are listed and can be followed
The app SHALL list the portal sessions it is running, each with its target, start time, the device that started it, how many viewers it has, whether it is still running, the session's model and its worktree (null when unknown or when it runs in the project folder). Several viewers SHALL be able to open one session at once and all SHALL see the same conversation. A viewer that opens or reopens a session SHALL first see its history.

#### Scenario: Second device follows along
- **WHEN** a session is open on the PC and a paired phone opens the same session
- **THEN** both show the same conversation, and new entries appear on both as they are produced

#### Scenario: Reconnect redraws the screen
- **WHEN** a viewer reloads the page while a session is running
- **THEN** the view shows the session's history again and keeps updating

#### Scenario: Any viewer can type
- **WHEN** two viewers have a session open and either sends a message
- **THEN** the message reaches the session and both viewers see it and the reply

#### Scenario: Row carries model and worktree
- **WHEN** a client fetches the terminals list while a session runs in a worktree with a known model
- **THEN** that session's row carries the model and the worktree name

### Requirement: Portal sessions keep running without a viewer
A portal session SHALL keep running when every viewer disconnects, when a device's browser is closed, and when the app's backend restarts. It SHALL end only when Claude Code exits, when a viewer ends it, or when the machine or the session host stops.

#### Scenario: All viewers leave
- **WHEN** the only viewer of a running session closes the page
- **THEN** the session keeps running and is still listed

#### Scenario: Backend restarts
- **WHEN** the backend restarts while a portal session is running
- **THEN** the session is still running and can be opened again once the backend is back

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

### Requirement: Portal sessions refuse tool calls outside their project
Each portal session SHALL refuse a Claude Code tool call that names a file or folder outside its project's folder, which includes that project's worktrees and subfolders, and SHALL tell Claude why. This guard SHALL apply only to portal sessions, never to sessions started in the user's own terminal. It is a guard against mistakes, not a security boundary.

#### Scenario: Read outside the project refused
- **WHEN** Claude in a portal session tries to read a file in a folder outside its project
- **THEN** the tool call is refused with a reason naming the project folder as the limit

#### Scenario: Shell command leaving the project refused
- **WHEN** Claude in a portal session tries to run a shell command that names a path outside its project, such as `cd ../..`
- **THEN** the tool call is refused

#### Scenario: Work inside a worktree allowed
- **WHEN** a portal session started in a project tries to edit a file in one of that project's worktrees
- **THEN** the tool call is not refused by the guard

#### Scenario: Terminal sessions unaffected
- **WHEN** the user starts `claude` in their own terminal
- **THEN** no portal guard applies to it

### Requirement: Portal sessions are linked to their live session
While a portal session runs, its Claude Code session SHALL appear in the Live sessions list like any other, and its control view SHALL offer to open its conversation. Its pending prompts, context and auto-approve SHALL work as for any live session. This SHALL also hold for a portal session started with continue or resume.

#### Scenario: Open terminal from the Live list
- **WHEN** the user opens the control view of a live session that a portal session runs
- **THEN** it offers a button that opens that session's conversation

#### Scenario: Resumed session is still linked
- **WHEN** a portal session started with resume or continue is running
- **THEN** the Live list shows that session with its open button, and the view shows its conversation

#### Scenario: Terminal-started session has no terminal button
- **WHEN** the user opens the control view of a live session started in their own terminal
- **THEN** no open button is shown, and a resume button is offered instead

### Requirement: Other devices reach portal sessions only while Remote mode is ready
A device other than the machine running the app SHALL be able to list, start, open, send to, answer prompts in, or end a portal session only while Remote mode is ready and only as a paired device. When Remote mode turns off, every connection to a portal session from another device SHALL close at once, and the sessions SHALL keep running. The machine's own browser SHALL always have access. A page that cannot be used for either reason SHALL say why on screen instead of redirecting: an unpaired device SHALL see "This device isn't paired yet" with a "Pair this device" button, and a device while Remote mode is off SHALL see "Remote access is off" with a "Back to Live" button.

#### Scenario: Remote mode turns off
- **WHEN** a paired phone has a conversation open and Remote mode turns off
- **THEN** the phone's connection closes and the session keeps running on the PC

#### Scenario: Unpaired device refused
- **WHEN** a device with a valid access token but no pairing asks to start or open a session
- **THEN** the request is refused and the device is offered pairing

#### Scenario: Unpaired device sees the pairing screen
- **WHEN** an unpaired device opens Terminals or a session address while Remote mode is on
- **THEN** it sees "This device isn't paired yet", "Pair it with your PC to use terminals from here." and a "Pair this device" button that opens device pairing

#### Scenario: Remote mode off shows a screen
- **WHEN** a device other than the PC opens Terminals while Remote mode is off
- **THEN** it sees "Remote access is off" and "Terminals on other devices need Remote mode. Turn it on from Settings on the PC, then reload this page." and a "Back to Live" button, and it is not redirected

#### Scenario: PC's own browser
- **WHEN** Remote mode is off and the PC's own browser opens a portal session
- **THEN** the conversation opens

### Requirement: A worktree can be created from the portal
The app SHALL let the user create a worktree for a listed project. The request SHALL carry the project and a name and type, never a path. The server SHALL run `git worktree add` on the project's repository root, creating `.trees/<name>` on a new branch `<type>/<name>` from the branch checked out there, then start a session in it. The name SHALL be letters, digits, `-` and `_` only, and the type a short word of the same characters.

#### Scenario: Create and start
- **WHEN** the user picks a listed project, chooses a new worktree named `stop-print` of type `fix`, and starts
- **THEN** the folder `.trees/stop-print` exists on branch `fix/stop-print` and a session runs in it

#### Scenario: Invalid name refused
- **WHEN** the name contains a path separator, a dot, a space or is empty
- **THEN** the request is refused, nothing is created and nothing starts

#### Scenario: Existing folder or branch refused
- **WHEN** the folder `.trees/<name>` or the branch `<type>/<name>` already exists
- **THEN** the request is refused with a message saying which one, and nothing starts

#### Scenario: Git failure shown
- **WHEN** `git worktree add` fails
- **THEN** git's message is shown to the user and no session starts

#### Scenario: Worktree folder not recognized
- **WHEN** `.trees` is not among the recognized worktree folders
- **THEN** creation is refused with a message saying so

#### Scenario: Created from a worktree project
- **WHEN** the picked project entry is itself a worktree of a repository
- **THEN** the new worktree is created under that repository's root, not inside the worktree

### Requirement: Live and recently ended sessions are listed
The Terminals list SHALL show every live Claude Code session, including those started in the user's own terminal, as well as portal sessions. A session that stops being live SHALL stay listed as exited, with when it ended, for at least ten minutes. The app SHALL remember such sessions in memory only, so a backend restart forgets those not run by a portal session. A session without a portal terminal SHALL show no exit code. On a tablet or desktop the list SHALL be the sessions rail of the Terminals shell and SHALL stay visible while a session is open; its heading SHALL read "Terminals". When no session is listed, the shell SHALL show the empty state instead of the rail's rows.

#### Scenario: Terminal-started session is listed
- **WHEN** the user starts `claude` in their own terminal
- **THEN** the session appears in the Terminals list as running, marked as started outside the portal

#### Scenario: Ended session stays listed
- **WHEN** a session started in the user's own terminal ends
- **THEN** it stays in the list as exited with its end time for at least ten minutes, then disappears

#### Scenario: Backend restart forgets ended terminal sessions
- **WHEN** the backend restarts after a terminal-started session ended
- **THEN** that session is no longer listed

#### Scenario: Rail beside an open session
- **WHEN** the user opens a session on a desktop-width screen
- **THEN** the list stays on the left and the session fills the right column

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

### Requirement: The terminal view offers auto-approve for its session
The conversation view SHALL offer the auto-approve switch for the Claude session it shows, on the machine running the app and on a paired device allowed to use portal sessions. The switch SHALL appear while that session is live and its session id is known. It SHALL show the current state, including the device that switched it on, and SHALL show the server's message when a switch is refused.

#### Scenario: Paired phone switches auto-approve on
- **WHEN** a paired phone has a live session's conversation open while Remote mode is ready and the user turns the switch on
- **THEN** auto-approve is on for that session, and the Sessions page on the PC shows it as on, switched on by that phone

#### Scenario: PC uses the switch in the terminal view
- **WHEN** the PC's own browser has a live session's conversation open
- **THEN** the view shows the same auto-approve switch, with the same state as the Sessions page

#### Scenario: Session id not known yet
- **WHEN** a portal session has just started and its Claude session id is not known yet
- **THEN** the view shows no auto-approve switch until it is known

#### Scenario: Session no longer live
- **WHEN** the session shown in the view has exited
- **THEN** no auto-approve switch is shown

#### Scenario: No prompt relayed yet
- **WHEN** no prompt has been relayed since the backend started and a portal session is live
- **THEN** the view shows the auto-approve switch for that session

#### Scenario: Switch refused
- **WHEN** the server refuses a switch, for example because Remote mode turned off a moment earlier
- **THEN** the switch keeps its previous state and the view shows the refusal message

### Requirement: A portal session is shown as a conversation
The view of a portal session SHALL show its conversation, not a terminal screen: the user's messages, Claude's replies, Claude's reasoning text, and each tool call with its result. Each entry SHALL show who wrote it and when, with a date break between days. All text SHALL wrap to the screen width, and no part of the view SHALL scroll sideways.

#### Scenario: Reply and tool call shown
- **WHEN** the user sends "run the tests" and Claude runs a shell command and replies
- **THEN** the view shows the user's message, a tool card naming the command, and Claude's reply, in that order

#### Scenario: Long line wraps
- **WHEN** a tool result holds a line longer than the screen is wide
- **THEN** the line wraps and the view does not scroll sideways

### Requirement: Tool cards expand to show their detail
Each tool call SHALL be shown as a card that names the tool and its main argument, collapsed by default, and that expands to show the full input and result. A shell command that failed SHALL be shown expanded. The card of a file edit (the Edit, MultiEdit and Write tools) SHALL, when expanded, show the edit as a diff with added lines marked "+" and removed lines marked "-" in place of the raw input, and SHALL have a "Review in Changes" button that opens the session's Changes view (the Changes tab, or Split on the desktop width) with that file's entry open. Reading and searching tools SHALL stay collapsed without a diff.

#### Scenario: Expand a tool card
- **WHEN** the user taps a collapsed tool card for a file edit
- **THEN** the card shows the edit as a diff with "+" and "-" marks, its result, and a "Review in Changes" button

#### Scenario: Failed command open by default
- **WHEN** a shell command run by Claude exits with an error
- **THEN** its card is shown expanded with the output

#### Scenario: Review in Changes
- **WHEN** the user presses "Review in Changes" on an edit card for `src/app.py`
- **THEN** the Changes view shows with the `src/app.py` entry open and in view

#### Scenario: Edit tool with an unfamiliar input
- **WHEN** an edit card's input has none of the fields the diff is built from
- **THEN** the card shows the raw input as before and still offers "Review in Changes"

### Requirement: Opening a session shows its newest history first
Opening a portal session SHALL show its most recent 200 conversation entries, scrolled to the newest, and SHALL load earlier entries when the user scrolls to the top. When earlier entries exist, the top of the conversation SHALL show the line "Showing the last 200 messages" above a "Load earlier" button, and pressing the button SHALL load the next 200 earlier entries and keep the reader's place. Once earlier entries have been loaded the line SHALL be removed, and the button SHALL stay while still earlier entries exist. A viewer that opens or reopens a running session SHALL see every entry written while it was away, taken from the session's saved conversation.

#### Scenario: Long session opens fast
- **WHEN** the user opens a session with 1,000 entries
- **THEN** the newest 200 are shown and earlier ones load as the user scrolls up

#### Scenario: Nothing missed while away
- **WHEN** a phone loses its connection while Claude writes three replies, then reconnects
- **THEN** the view shows all three replies

#### Scenario: The window is named
- **WHEN** the user opens a session with 1,000 entries
- **THEN** the top of the conversation shows "Showing the last 200 messages" and a "Load earlier" button

#### Scenario: Load earlier by button
- **WHEN** the user presses "Load earlier"
- **THEN** the 200 entries before the oldest shown appear above it, the reader's place is kept, and the line "Showing the last 200 messages" is gone

#### Scenario: A short session shows neither
- **WHEN** the user opens a session with 150 entries
- **THEN** the view shows no "Showing the last 200 messages" line and no "Load earlier" button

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

### Requirement: Typing a slash lists the session's commands
Typing `/` at the start of the message box SHALL list the slash commands the session itself reports it accepts, narrowed as the user types. Choosing one SHALL put it in the message box. On a narrow screen a "/ Commands" chip SHALL type the slash.

#### Scenario: List narrows as you type
- **WHEN** the user types `/co` in the message box
- **THEN** the list shows only the session's commands that start with `co`, such as `/compact`

#### Scenario: Command the session does not report
- **WHEN** a command is not among the ones the session reports
- **THEN** it is not offered in the list

### Requirement: The user can change the permission mode
The view SHALL show the session's permission mode and SHALL let the user change it from a mode picker. The change SHALL apply to the session's next tool call. The picker SHALL offer "Ask each time", "Accept edits" and "Plan only" on every device, and "Auto-approve", which skips every question, only on the PC running the app. The server SHALL refuse a switch to "Auto-approve" from any other device. "Auto-approve" is the mode earlier called "Ask nothing"; it is not the switch for relayed prompts.

#### Scenario: Switch to accept edits
- **WHEN** the user picks "Accept edits" in the mode picker
- **THEN** the view shows the new mode and the next file edit is not asked about

#### Scenario: Ask nothing on the PC
- **WHEN** the user on the PC picks "Auto-approve"
- **THEN** the session runs its next tool calls without asking, and the out-of-project guard still refuses calls outside the project

#### Scenario: Ask nothing from a paired device
- **WHEN** a paired phone sends a switch to Auto-approve
- **THEN** the switch is refused with an error, the session keeps its mode, and the phone's picker does not offer that mode

### Requirement: Permission requests are answered with buttons
When a portal session asks to use a tool, the view SHALL show a permission card with the tool's description above its command or input, and Deny, Allow and "Always allow" controls. The answer SHALL reach the session. "Always allow" SHALL add the rule the session suggests for that tool. The card SHALL be the one raised card in the conversation, with a warning-coloured border. Deny SHALL come first and Allow second, on every screen size, and Allow SHALL be the primary button. "Always allow" SHALL be a quiet link next to the pair on wide screens and under it on a phone, not a third button. A request answered on another screen SHALL show "Answered elsewhere" and its buttons SHALL go away.

#### Scenario: Allow a command
- **WHEN** Claude asks to run `npm test` with the description "Run the unit tests" and the user taps Allow
- **THEN** the card shows "Run the unit tests" above `npm test`, the command runs, and the card shows it was allowed

#### Scenario: Deny a command
- **WHEN** the user taps Deny on a permission card
- **THEN** the command does not run and Claude is told it was denied

#### Scenario: Button order and the quiet link
- **WHEN** a permission card is shown at desktop, tablet or phone width
- **THEN** Deny is before Allow, Allow is the primary button, and "Always allow" is a link-style control that is not styled as a button

#### Scenario: Always allow adds the suggested rule
- **WHEN** the user chooses "Always allow" on the card
- **THEN** the command runs and the rule the session suggests for that tool is added

#### Scenario: Answered on another screen
- **WHEN** the same request is answered in the Live list while this card is open
- **THEN** the card is replaced by the tool name and "Answered elsewhere", and no Deny, Allow or "Always allow" control remains

### Requirement: Questions Claude asks are answered in the view
When a portal session asks the user a multiple-choice question, the view SHALL show the question and its options, and the user's choice SHALL reach the session as the answer.

#### Scenario: Answer a question
- **WHEN** Claude asks "Red or blue?" with the options Red and Blue and the user picks Blue
- **THEN** Claude receives Blue as the answer and continues

### Requirement: Plan approval is answered in the view
When a portal session in plan mode finishes a plan and asks to start, the view SHALL show the plan text with Approve and "Keep planning" controls. Approve SHALL let the session leave plan mode and continue. "Keep planning" SHALL take an optional note, which SHALL reach the session as the reason, and the session SHALL stay in plan mode.

#### Scenario: Approve a plan
- **WHEN** the session shows a plan and the user taps Approve
- **THEN** the session leaves plan mode and starts on the plan

#### Scenario: Keep planning with a note
- **WHEN** the user taps "Keep planning" with the note "also add a test"
- **THEN** the session stays in plan mode and revises the plan with that note

### Requirement: Clearing the conversation starts a new session in the same view
When the user sends `/clear` in a portal session, the view SHALL keep showing that portal session, SHALL mark where the conversation was cleared, and SHALL follow the new session id Claude Code gives it. The conversation before the clear SHALL stay saved under its old id and SHALL be resumable like any ended session.

#### Scenario: Clear in a portal session
- **WHEN** the user sends `/clear`
- **THEN** the view shows a "Conversation cleared" marker, new messages belong to the new session id, and the Live list shows the new id for this portal session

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

### Requirement: Only one process runs a session
The app SHALL never start a portal session for a session id that a live process already runs, whether in the portal or elsewhere. A resume or continue SHALL keep the session's own id and SHALL add to the same saved conversation.

#### Scenario: Resume keeps the id
- **WHEN** an ended session is resumed in the portal
- **THEN** the portal session has the same session id and its conversation continues the saved one

#### Scenario: Second start refused
- **WHEN** a resume request names a session that a live process already runs
- **THEN** the request is refused and nothing starts

### Requirement: Resume opens a session already running in the portal
Resume on a session that a portal session already runs SHALL open that portal session instead of starting anything. Such a row SHALL show an open arrow in place of the Resume icon.

#### Scenario: Already in Terminals
- **WHEN** the user chooses Resume on a session already running in the portal
- **THEN** its conversation view opens and no new process starts

### Requirement: Resume guides the user to move a session out of their own terminal
Resume on a session that runs in a process the portal did not start SHALL open a dialog that names the session and its folder, and guides the user to exit Claude Code there. Its Resume button SHALL stay disabled while the session runs, and the dialog SHALL notice within a few seconds when it has ended, then enable Resume. The app SHALL NOT stop that process itself.

#### Scenario: User exits in their terminal
- **WHEN** the dialog is open and the user types `/exit` in their terminal
- **THEN** within a few seconds the dialog shows the session has ended and its Resume button is enabled

#### Scenario: Resume after moving
- **WHEN** the session has ended and the user chooses Resume in the dialog
- **THEN** the session resumes in the portal with the same id and its conversation view opens

#### Scenario: Cancel leaves it running
- **WHEN** the user cancels the dialog
- **THEN** the session keeps running in their terminal and nothing starts

#### Scenario: Check again
- **WHEN** the user chooses "Check again" in the dialog
- **THEN** the dialog checks at once whether the session still runs

### Requirement: Manage Sessions offers Resume
On the PC and on wide screens, each row of the Manage Sessions page SHALL have an Actions column with a Resume icon. The icon SHALL be disabled with a reason when the session's folder no longer exists or when the portal is at its limit of running sessions, and SHALL be an open arrow when the session already runs in the portal. On a narrow screen, Resume SHALL be offered only for the sessions in the Terminals list.

#### Scenario: Resume from Manage Sessions
- **WHEN** the user chooses Resume on an ended session's row and the portal is below its limit
- **THEN** the session resumes in the portal and its conversation view opens

#### Scenario: Folder gone
- **WHEN** a session's folder no longer exists
- **THEN** its Resume icon is disabled and says the folder is gone

#### Scenario: At the limit
- **WHEN** the portal is at its limit
- **THEN** every Resume icon that would start a process is disabled and says "You have reached the limit of running sessions. End one to start another."

### Requirement: The number of portal sessions running at once is a setting
The app SHALL run at most the number of portal sessions set in Settings, 4 when never set. A start, continue or resume while that many run SHALL be refused with a message naming the limit and where to change it, and SHALL start nothing. The Terminals page and Manage Sessions SHALL also disable New session and every Resume at the limit, as the requirements on the limit and on Resume describe, but the refusal SHALL stay the rule when a request arrives anyway. Lowering the setting SHALL NOT end running sessions. Sessions outside the portal SHALL NOT count.

#### Scenario: Limit reached
- **WHEN** the limit is 4, four portal sessions run, and a request to resume another arrives
- **THEN** the request is refused with a message saying 4 of 4 are running and that the limit is set in Settings

#### Scenario: Lowered below the running count
- **WHEN** five portal sessions run and the user sets the limit to 3
- **THEN** all five keep running and new starts are refused until fewer than 3 run

#### Scenario: Own terminal not counted
- **WHEN** three sessions run in the user's own terminal and none in the portal
- **THEN** a portal session can start

#### Scenario: Buttons follow the limit
- **WHEN** the user lowers the limit to 3 while five sessions run
- **THEN** the Terminals page shows the limit sentence and New session is disabled

### Requirement: A session can start new or continue
A start request SHALL carry one mode, new or continue, and MAY carry a separate `permission_mode`. New SHALL start a fresh Claude Code session. Continue SHALL resume the chosen folder's most recent session by its id, under the same one-process rule and dialog as Resume. Both SHALL count toward the limit and SHALL carry the same guard as any portal session. The New session dialog offers new sessions only; `continue` stays accepted by the route.

#### Scenario: Continue the last session in a worktree
- **WHEN** a start request names a worktree with mode continue, and its most recent session is not running
- **THEN** that session resumes in the portal with its own id

#### Scenario: Continue a session still open in a terminal
- **WHEN** the folder's most recent session still runs in the user's own terminal and a continue request arrives
- **THEN** the dialog that guides the user to exit it opens, as for Resume

#### Scenario: Mode and permission mode are separate
- **WHEN** a start request carries mode new and `permission_mode` `acceptEdits`
- **THEN** a fresh session starts in Accept edits mode

### Requirement: The phone hides the tab bar inside a session
On a narrow screen, the conversation view SHALL hide the bottom tab bar and SHALL show a back arrow that returns to the Terminals list.

#### Scenario: Back to the list
- **WHEN** a phone shows a conversation and the user taps the back arrow
- **THEN** the Terminals list is shown with the tab bar

### Requirement: The phone session header shows branch and mode and a switch button
On a narrow screen the session header SHALL show a back arrow, the session name, a second line reading `worktree · model`, a "Session details" info button and a switch button. The worktree SHALL read "Project folder" when the session has none, and the model SHALL be left out while unknown. The switch button SHALL carry a badge with the number of sessions waiting for the user, and its accessible name SHALL be "Switch terminal, N waiting for you", or "Switch terminal" when none wait. The branch SHALL NOT be shown in the header; it is in the session details sheet.

#### Scenario: Sessions are waiting
- **WHEN** a phone shows a session and two other sessions wait for the user
- **THEN** the switch button shows the badge 2 and is named "Switch terminal, 2 waiting for you"

#### Scenario: No session waits
- **WHEN** no session waits for the user
- **THEN** the switch button shows no badge and is named "Switch terminal"

#### Scenario: Worktree and model shown
- **WHEN** a phone shows a session in a worktree named fix-tax-rounding with a known model
- **THEN** the second line reads the worktree name, a dot and the model name

#### Scenario: Model unknown
- **WHEN** the session has reported no model yet
- **THEN** the second line shows only the worktree, with no dot

#### Scenario: Branch unknown
- **WHEN** the session has no live data yet
- **THEN** the header is unchanged and the session details sheet has no Branch row

### Requirement: A strip of chips switches between sessions on a phone
On a narrow screen a one-line strip labelled "Your terminals" SHALL sit below the header with two session chips, which SHALL always include the open session, and a "…" chip when more sessions are listed. The other chip SHALL be the first listed session that is not the open one. Each chip SHALL show a status dot (needs you, working or idle) and the session name, and the open session's chip SHALL be marked. The "…" chip SHALL be named "N more terminals. Open the terminals list", where N is the number of sessions not shown, and SHALL open the Terminals list. The strip SHALL NOT scroll sideways and SHALL NOT appear when only one session is listed.

#### Scenario: Switch by chip
- **WHEN** the user taps the other session's chip
- **THEN** that session's conversation opens

#### Scenario: Too many sessions
- **WHEN** six sessions are listed
- **THEN** the strip shows two chips, one of them the open session, and a "…" chip named "4 more terminals. Open the terminals list"

#### Scenario: Open session is deep in the list
- **WHEN** the open session is the fifth listed session
- **THEN** the strip still shows its chip

#### Scenario: Two sessions
- **WHEN** exactly two sessions are listed
- **THEN** the strip shows both chips and no "…" chip

#### Scenario: Status is not colour alone
- **WHEN** chips show sessions that need the user, work and idle
- **THEN** the dots differ in shape as well as colour

### Requirement: A bottom sheet lists every session
The switch button SHALL open a bottom sheet titled "Your terminals" with one row per listed session: a status dot, the name, its last activity and a status of "Waiting for you", "Working" or "Idle". The sheet SHALL end with an "All terminals and new session" button that opens the Terminals list. The last activity SHALL be the session's last message and its age from the live data, and SHALL fall back to the start or end time when the session has no live data.

#### Scenario: Pick a row
- **WHEN** the user taps a row in the sheet
- **THEN** the sheet closes and that session's conversation opens

#### Scenario: Open the list
- **WHEN** the user taps "All terminals and new session"
- **THEN** the Terminals list opens

#### Scenario: Session without live data
- **WHEN** a listed session has no live data
- **THEN** its row shows the time it started or ended instead of a last message

### Requirement: Quick replies fill the message box
On every screen size a row labelled "Quick replies" SHALL sit above the message box with the chips Continue, Summarize, Run the tests and "/ Commands", and SHALL show only while the session is Idle. While the session is Working, Waiting for you, Ended or Crashed the row SHALL NOT be shown. A text chip SHALL put its text in the message box and SHALL NOT send it. The "/ Commands" chip SHALL type the slash.

#### Scenario: Chip fills the box
- **WHEN** the session is Idle and the user taps "Summarize"
- **THEN** the message box holds "Summarize" and nothing is sent until the user sends it

#### Scenario: Shown on a wide screen
- **WHEN** a desktop or tablet shows an Idle session
- **THEN** the "Quick replies" row is shown above the message box

#### Scenario: Hidden while working
- **WHEN** the session is Working
- **THEN** no "Quick replies" row is shown

#### Scenario: Session ended
- **WHEN** the session has ended
- **THEN** no "Quick replies" row is shown

### Requirement: The phone Terminals list groups sessions into cards
On a narrow screen the Terminals list SHALL group sessions under "Needs you", "Working" and "Idle and ended". Each card SHALL show a status dot, the name, the age of its last activity and one line of what the session is doing or last said. An ended session SHALL show a Resume button.
A session that is starting (see the terminal-session-start-limit change) SHALL be listed under "Working". A crashed session SHALL be listed under "Idle and ended" and SHALL also show a Resume button. A group with no sessions SHALL NOT be shown.

#### Scenario: Card for a session that needs the user
- **WHEN** a session has a pending permission request
- **THEN** it is listed under "Needs you" with a filled dot and a line such as "Wants to run git commit"

#### Scenario: Ended session
- **WHEN** a session has ended
- **THEN** it is listed under "Idle and ended" with a square dot, "Ended, exit code 0" and a Resume button

#### Scenario: A session crashed
- **WHEN** a session's Claude process exited without being asked to
- **THEN** it is listed under "Idle and ended" with a warning triangle, the word "Crashed" and a Resume button, and it is not shown as a normal end

#### Scenario: A group is empty
- **WHEN** no session is working
- **THEN** no "Working" heading is shown

### Requirement: List cards use small icon indicators
Each card on the phone Terminals list SHALL show icon indicators for the branch or worktree, +/- line counts, the permission mode and "runs on the PC". Status SHALL be shown by shape as well as colour: a filled dot, a spinning ring, an empty ring and a square for ended.
Each card SHALL also show the model as a tag once it is known, and a task-count tag worded "1 task" or "N tasks" while the session has one or more background tasks that are running or waiting. A card SHALL show no model tag while the model is unknown, and no task tag when the count is zero. An ended or crashed card SHALL show no task tag. A crashed session SHALL be shown by a triangle, a fifth shape beside the four above. A row for a terminal Claude Code runs outside the portal has no model and no tasks and SHALL show neither tag.

#### Scenario: No changes yet
- **WHEN** a session's folder has no uncommitted changes
- **THEN** its card shows no +/- tag

#### Scenario: Status shapes differ
- **WHEN** cards show sessions that need the user, work, are idle, have ended and have crashed
- **THEN** the five dots differ in shape as well as colour

#### Scenario: A session with background tasks
- **WHEN** a session reports its model as "Opus 5.5" and has three running or waiting tasks
- **THEN** its card shows the tags "Opus 5.5" and "3 tasks"

#### Scenario: One task
- **WHEN** a session has exactly one running task
- **THEN** its card shows "1 task"

#### Scenario: No model yet and no tasks
- **WHEN** a session has not yet reported a model and has no tasks
- **THEN** its card shows neither a model tag nor a task tag, and no placeholder name

### Requirement: An icon legend explains the list's indicators
The phone Terminals list SHALL have an information button named "What the icons mean" that opens and closes a legend. The legend SHALL list every indicator the cards use with its meaning: the four status dots, branch or worktree, lines added and removed, each permission mode, auto-approve and runs on the PC.
The legend SHALL list, in this order, each beside its meaning: "Filled dot: waiting for you", "Spinning ring: working or starting", "Empty ring: idle", "Square: ended", "Triangle: crashed", "Branch or worktree", "Model", "Background tasks", "Cross: a task failed", "Tick: a task is done", "Lines added and removed", the four permission mode names ("Ask each time", "Accept edits", "Plan only", "Auto-approve") and "Runs on the PC". The mode "Auto-approve" is the mode that asks nothing. A card can also show the separate switch that approves relayed prompts, and the legend SHALL list that indicator as "Relayed prompts approved automatically", so the two are not confused.

#### Scenario: Open the legend
- **WHEN** the user taps "What the icons mean"
- **THEN** the legend lists each indicator beside its meaning, in the order above, and the button reports it is expanded

#### Scenario: The user closes the legend
- **WHEN** the legend is open and the user taps "What the icons mean" again
- **THEN** the legend is hidden and the button reports it is collapsed

#### Scenario: The legend covers the cards
- **WHEN** a card can show a tag or a status shape
- **THEN** the legend has an entry for it

### Requirement: New session opens from a sheet on the phone
On a narrow screen the Terminals list SHALL show a "New session" button that opens a bottom sheet holding the same fields as the New session dialog (project, worktree, "Ask before") with Cancel and Start. Starting SHALL behave as the dialog does, including the pending row, the failed-start sentence and the limit rules. The phone SHALL NOT offer "Auto-approve".

#### Scenario: Start from the sheet
- **WHEN** the user opens the sheet, picks a project and taps Start
- **THEN** a "Starting..." row appears and the session's conversation opens when it is ready

#### Scenario: Cancel
- **WHEN** the user taps Cancel
- **THEN** the sheet closes and nothing starts

#### Scenario: Failed start on the phone
- **WHEN** the start fails
- **THEN** the sheet reopens with the choices and one sentence of reason

### Requirement: The terminals list reports line counts and mode per session
The terminals list route SHALL include, for each session whose folder is a git work tree, the number of files changed and lines added and removed by uncommitted changes, and SHALL include the permission mode of each portal session. The server SHALL cache the counts per folder and refresh them no more often than every 15 seconds, so listing never runs git on every request. A folder that is not a git work tree, or a git failure, SHALL give no counts and SHALL NOT fail the list.
The route SHALL also include, on every row, `model` (the model name the session last reported, or null while unknown or for a terminal the portal does not run) and `task_count` (the number of the session's background tasks that are running or waiting; 0 when none, when the session has ended and for a terminal the portal does not run). Neither field SHALL need a new git call or a new SDK call: they are read from what the terminal host already holds.

#### Scenario: Counts are cached
- **WHEN** the list is requested several times within 15 seconds
- **THEN** git is run at most once per folder

#### Scenario: Not a git folder
- **WHEN** a session's folder is not a git work tree
- **THEN** the row has no counts and the list still returns

#### Scenario: Mode in the row
- **WHEN** a portal session runs in Accept edits mode
- **THEN** its row reports that permission mode

#### Scenario: Model and tasks on a portal row
- **WHEN** a portal session has reported a model and has two running tasks and one finished task
- **THEN** its row reports that model and `task_count` 2

#### Scenario: Model not yet known
- **WHEN** a portal session has not yet reported a model
- **THEN** its row has `model` null and the list still returns

#### Scenario: A terminal the portal does not run
- **WHEN** a live session runs in the user's own console
- **THEN** its row has `model` null and `task_count` 0

#### Scenario: An ended session
- **WHEN** a portal session has ended while a task was still running
- **THEN** its row has `task_count` 0

### Requirement: A session host that fails to start leaves a record of why
The output of the terminal session host, including a crash while it starts, SHALL be written to a log file in the app's data folder, so the cause of a failed start can be read afterwards. The log SHALL NOT grow without limit.

#### Scenario: Host crashes while starting
- **WHEN** the session host exits with an error before it is ready, for example because a module it imports is missing
- **THEN** its error output, including the traceback, is in the host log file

#### Scenario: The unavailable error points to the log
- **WHEN** a terminal request fails because the host did not start in time
- **THEN** the response is 503, its message names the host log file and the end of the host's output is written to the backend's own log

#### Scenario: Many starts over time
- **WHEN** the host has been started many times
- **THEN** the log holds the newest output and stays within a fixed size

### Requirement: The Terminals page SHALL be a two-column shell on a desktop
At 1024 px and wider, the Terminals pages SHALL show the sessions rail in a left column and the open session, or a message, in a right column. Choosing a row in the rail SHALL open that session in the right column without leaving the shell, and the address SHALL change to that session's address so it can be opened again or shared with the same device. The rail SHALL end with a "Paired devices" link that opens the devices page in the right column.

#### Scenario: Open a session from the rail
- **WHEN** the user picks a session in the rail at 1440 px wide
- **THEN** the session opens on the right, the rail stays, and the picked row is marked as the open one

#### Scenario: Reload keeps the session open
- **WHEN** the user reloads the page while a session is open
- **THEN** the same session opens in the right column with the rail beside it

#### Scenario: Devices page inside the shell
- **WHEN** the user picks "Paired devices" in the rail
- **THEN** the devices page shows in the right column and no session is marked open

### Requirement: The Terminals page SHALL be a strip and a drawer on a tablet
Between 640 px and 1023 px wide, the Terminals pages SHALL show a slim strip of status dots, one per listed session, beside the open session. Choosing the strip's menu button SHALL open the sessions rail as a drawer over the session, and choosing a row, the scrim or Esc SHALL close it. The drawer SHALL hold the same rows, "New session" button and "Paired devices" link as the desktop rail. The strip SHALL keep the one dot shape and colour per state that the rail rows use.

#### Scenario: Open the drawer
- **WHEN** the user chooses the strip's menu button on a tablet while a session is open
- **THEN** the sessions rail opens as a drawer over the session

#### Scenario: Pick a row in the drawer
- **WHEN** the user picks a session row in the open drawer
- **THEN** the drawer closes and that session is shown

#### Scenario: Dot opens its session
- **WHEN** the user taps a status dot in the strip
- **THEN** that session opens without opening the drawer

### Requirement: The Terminals page SHALL show an empty state when there are no sessions
When no session is listed, the Terminals page SHALL show "No terminals yet", the sentence "Claude sessions you start here run on this PC. They keep going when you close this page.", a "New session" button and a "Resume a past session in Manage Sessions" link to the Manage Sessions page. On a tablet and a desktop this SHALL fill the session column, and the rail's own "New session" button SHALL be quiet so the page has one primary action.

#### Scenario: First visit
- **WHEN** the user opens Terminals and no session is listed
- **THEN** "No terminals yet" shows with a primary "New session" button and the Manage Sessions link, and the rail shows "No sessions yet."

#### Scenario: Link to Manage Sessions
- **WHEN** the user chooses "Resume a past session in Manage Sessions"
- **THEN** the Manage Sessions page opens

### Requirement: The Terminals page SHALL ask the user to pick a session when none is open
When sessions are listed but none is open on a tablet or desktop, the session column SHALL show "Pick a session". When at least one session is waiting for the user, it SHALL add "One of your sessions is waiting for you." and a button "Open <name>" for the first waiting session in the rail's order.

#### Scenario: Sessions exist, none open
- **WHEN** the user opens `/terminals` on a desktop and sessions are listed, none waiting
- **THEN** the right column reads "Pick a session"

#### Scenario: One is waiting
- **WHEN** a session is waiting for the user and none is open
- **THEN** the right column also reads "One of your sessions is waiting for you." with a button "Open <name>" that opens it

### Requirement: A session reports its model and worktree
Each portal session SHALL report its `model` and `worktree` on its list record and its socket `status` frame. The model SHALL come from the SDK's init message or a reply, SHALL follow a later change and SHALL be null until then. The worktree SHALL be the worktree folder's name, or null in the project folder. A late viewer's first `status` frame SHALL carry both.

#### Scenario: Model known after the first turn
- **WHEN** a new session has not yet received an init message or a reply
- **THEN** its record and status frame carry a null model
- **WHEN** the first init message of the session names a model
- **THEN** the record and a new status frame carry that model

#### Scenario: Model changes mid-session
- **WHEN** a reply names a different model than the one on record
- **THEN** the record and a new status frame carry the new model

#### Scenario: Started in a worktree
- **WHEN** a session is started or resumed in a worktree folder
- **THEN** its worktree is that folder's name

#### Scenario: Started in the project folder
- **WHEN** a session is started in a project's own folder
- **THEN** its worktree is null

#### Scenario: A viewer joins late
- **WHEN** a second device opens a session whose model is already known
- **THEN** the first status frame it receives carries the model and the worktree

### Requirement: The session header shows its context
The session header SHALL show, under the session name, a line reading `branch · Running on the PC · started HH:MM` (the branch left out when unknown), then a "Model" chip, a "Worktree" chip and the session's folder path. The Worktree chip SHALL show the worktree name, or "Project folder" when the session has no worktree. The folder path SHALL be the working directory the session was started in.

#### Scenario: Worktree session
- **WHEN** a session runs in a worktree named fix-tax-rounding with a known model
- **THEN** the header shows the Model chip, the Worktree chip "fix-tax-rounding" and the worktree's folder path

#### Scenario: Project folder session
- **WHEN** a session runs in the project's own folder
- **THEN** the Worktree chip reads "Project folder"

#### Scenario: Branch unknown
- **WHEN** the session has no live data
- **THEN** the line under the name omits the branch and starts with "Running on the PC"

### Requirement: The model is shown readably and never guessed
The Model chip and the phone's model text SHALL show a readable name for a model id the app knows (for example "Opus 5.5") and the id exactly as the SDK sent it otherwise. While the model is unknown they SHALL be left out, with no placeholder name in their place.

#### Scenario: Known model id
- **WHEN** the session's model is an id the app has a readable name for
- **THEN** the chip shows the readable name

#### Scenario: Unknown model id
- **WHEN** the session's model is an id the app has no readable name for
- **THEN** the chip shows the id as received

#### Scenario: Model not known yet
- **WHEN** a session has just started and has reported no model
- **THEN** the header shows no Model chip and no placeholder in its place

### Requirement: A phone sheet shows the session's details
On a narrow screen the session header SHALL carry an info button named "Session details: folder, worktree, model" that opens a bottom sheet titled "Session details". The sheet SHALL list Folder, Worktree, Branch, Model, "Ask before" (the session's permission mode) and "Running" (where it runs and when it started), leaving out a value that is unknown. The sheet SHALL close from its backdrop, and focus SHALL return to the info button.

#### Scenario: Open the details
- **WHEN** a phone user taps the info button
- **THEN** a sheet titled "Session details" lists the folder, worktree, branch, model, permission mode and start

#### Scenario: Unknown values
- **WHEN** the model is not known yet
- **THEN** the sheet has no Model row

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

### Requirement: The Terminals list reports how many portal sessions run and the limit
The terminals list route SHALL return, besides the rows, `running` (the number of portal sessions running now) and `max_running` (the limit set in Settings). Sessions outside the portal and ended sessions SHALL NOT count in `running`. The values SHALL be the same ones the server uses to refuse a start.

#### Scenario: Counts in the list
- **WHEN** the limit is 4 and two portal sessions run and one has ended
- **THEN** the list response says `running` is 2 and `max_running` is 4

#### Scenario: Own terminal not counted
- **WHEN** three sessions run in the user's own terminal and none in the portal
- **THEN** `running` is 0

### Requirement: The Terminals page shows the limit and disables starting at it
The Terminals page SHALL show "N of M sessions running on this PC" beside the list's header. While N is not below M, it SHALL show "You have reached the limit of running sessions. End one to start another." instead and SHALL disable "New session". On the PC the sentence SHALL carry a "Change the limit in Settings" link; another device SHALL see it without the link, because the limit can be saved only on the PC.

#### Scenario: Below the limit
- **WHEN** 2 of 4 sessions run
- **THEN** the page shows "2 of 4 sessions running on this PC" and New session is enabled

#### Scenario: At the limit on the PC
- **WHEN** 4 of 4 sessions run and the user is on the PC
- **THEN** the page shows "You have reached the limit of running sessions. End one to start another.", a "Change the limit in Settings" link, and New session is disabled

#### Scenario: At the limit on a paired device
- **WHEN** 4 of 4 sessions run and the user is on a paired phone
- **THEN** the sentence is shown, there is no Settings link, and New session is disabled

#### Scenario: Ending a session frees the button
- **WHEN** the limit is reached and the user ends a session
- **THEN** the counts update and New session is enabled again

### Requirement: Resume is disabled at the limit and says why
While the portal is at its limit, every Resume control SHALL be disabled with the reason "You have reached the limit of running sessions. End one to start another." This SHALL cover the Resume on an ended row of the Terminals list and the Resume icon of Manage Sessions. A disabled Resume SHALL NOT send a request. A Resume that is already disabled because the folder is gone SHALL keep that reason.

#### Scenario: Resume at the limit
- **WHEN** 4 of 4 sessions run and the user looks at an ended session's Resume
- **THEN** it is disabled and its reason is the limit sentence

#### Scenario: Both reasons apply
- **WHEN** the limit is reached and the ended session's folder is gone
- **THEN** Resume is disabled and says the folder is gone

### Requirement: The Settings page can be opened at its Terminals section
Opening the Settings page with `#terminals` in its address SHALL scroll to the "Terminals" section and leave the rest of the page unchanged. The "Change the limit in Settings" link SHALL open that address.

#### Scenario: Link opens the section
- **WHEN** the user follows "Change the limit in Settings"
- **THEN** the Settings page opens with the Terminals section in view

### Requirement: A start request can carry a permission mode
A start request SHALL accept an optional `permission_mode`, separate from `mode`, of `default`, `acceptEdits`, `plan` or `bypassPermissions`, and the session SHALL begin in it; without the field it begins in `default`. An unknown value SHALL be refused and start nothing. `bypassPermissions` SHALL be accepted only from the PC running the app. The out-of-project guard SHALL apply in every mode.

#### Scenario: Start in plan mode
- **WHEN** a start request carries `permission_mode` `plan`
- **THEN** the session starts and its record reports `plan`

#### Scenario: No field
- **WHEN** a start request carries no `permission_mode`
- **THEN** the session starts in `default`

#### Scenario: Unknown value
- **WHEN** a start request carries `permission_mode` `everything`
- **THEN** the request is refused and no session starts

#### Scenario: Auto-approve from a paired device
- **WHEN** a paired phone sends `permission_mode` `bypassPermissions`
- **THEN** the request is refused and no session starts

#### Scenario: Continue keeps its meaning
- **WHEN** a start request carries `mode` continue and `permission_mode` `acceptEdits`
- **THEN** the folder's most recent session resumes by its id in Accept edits mode

### Requirement: The New session dialog starts a new session with a project, a worktree and a permission mode
On the PC and on wide screens, "New session" SHALL open a dialog with Project, Worktree ("Project folder", each existing worktree, "+ new..."), "Ask before" (the four permission modes, "Ask each time" first), Cancel and Start. It SHALL start new sessions only; continuing is done with Resume. "+ new..." SHALL ask for a worktree name and type and start the session in the worktree made from them.

#### Scenario: Start with defaults
- **WHEN** the user opens the dialog, picks a project and presses Start
- **THEN** a new session starts in the project's folder in "Ask each time" mode

#### Scenario: Start in an existing worktree in Plan only
- **WHEN** the user picks a worktree and "Plan only" and presses Start
- **THEN** a new session starts in that worktree and the session reports "Plan only"

#### Scenario: New worktree
- **WHEN** the user picks "+ new...", enters a name and a type and presses Start
- **THEN** the worktree is created and the session starts in it

#### Scenario: No continue choice
- **WHEN** the user opens the dialog
- **THEN** it has no New/Continue selector

### Requirement: A permission-mode choice has the same four names everywhere
Wherever a permission mode is chosen or shown, the four modes SHALL be named "Ask each time" (`default`), "Accept edits" (`acceptEdits`), "Plan only" (`plan`) and "Auto-approve" (`bypassPermissions`). "Auto-approve" SHALL be offered only on the PC and SHALL say that nothing asks first. It is not the switch that approves relayed prompts, which is no permission mode.

#### Scenario: Names in the dialog
- **WHEN** the user opens the New session dialog on the PC
- **THEN** it offers "Ask each time", "Accept edits", "Plan only" and "Auto-approve"

#### Scenario: Phone does not offer Auto-approve
- **WHEN** a paired phone opens the New session sheet or the mode picker
- **THEN** only "Ask each time", "Accept edits" and "Plan only" are offered

#### Scenario: Session shows the new name
- **WHEN** a session runs in `bypassPermissions` mode
- **THEN** the mode picker's button says "Auto-approve"

### Requirement: A pending start shows as a row at once
When the user presses Start, the Terminals list SHALL show a row for the session at once, before the server has answered, with the project name, the word "Starting...", a spinning ring and a Cancel button. The dialog SHALL close when the row appears. When the server answers, the row SHALL become the real session row and open its conversation. Cancel SHALL stop waiting for the start; if the session had already been created, the page SHALL end it.

#### Scenario: Row appears on Start
- **WHEN** the user presses Start
- **THEN** a row reading "Starting..." with a spinner and Cancel is in the list before the server answers

#### Scenario: Start succeeds
- **WHEN** the server answers with the new session
- **THEN** the row becomes the session's normal row and its conversation opens

#### Scenario: Cancel
- **WHEN** the user presses Cancel on the starting row
- **THEN** the row goes away and no session keeps running from that start

### Requirement: A failed start keeps the dialog open with the user's choices
When a start fails, the page SHALL remove the pending row, SHALL reopen the New session dialog with the project, worktree and permission mode the user chose, and SHALL show one sentence saying why, with a "Try again" button. The reasons SHALL include "That folder no longer exists", "Couldn't make the worktree. That name is taken." and, at the limit, the limit sentence. A reason the page does not know SHALL be shown as the server's one-sentence message.

#### Scenario: Folder gone
- **WHEN** the chosen project's folder no longer exists and the user presses Start
- **THEN** the dialog is open with the same choices and says "That folder no longer exists"

#### Scenario: Worktree name taken
- **WHEN** the user creates a worktree whose name exists and presses Start
- **THEN** the dialog is open with the same choices and says "Couldn't make the worktree. That name is taken."

#### Scenario: Try again
- **WHEN** the user presses "Try again" after picking another project
- **THEN** a new start is sent with the changed choices

### Requirement: The session host keeps a list of each portal session's background tasks
The session host SHALL list each portal session's background tasks, each with an id, name, description, start time and state. A task SHALL start as "running" and SHALL end on a terminal status (completed, failed, stopped or killed) in either a task-notification or a task-updated message. A paused or pending status SHALL show as "waiting". Completed, stopped and killed SHALL be listed "done", and failed "failed". The host SHALL count starts and ends itself, as the SDK sends no running count.

#### Scenario: Task starts and ends by notification
- **WHEN** the SDK reports task `t1` as started and later sends a notification for `t1` with status completed
- **THEN** the list shows `t1` as running after the first message and as done after the second

#### Scenario: Task ends by update only
- **WHEN** the SDK reports task `t2` as started and later sends only a task-updated message for `t2` with status killed
- **THEN** the list shows `t2` as done, and the count of running tasks drops by one

#### Scenario: Task is paused
- **WHEN** a task-updated message gives a running task the status paused
- **THEN** the list shows that task as waiting, and shows it as running again when a later update gives it the status running

#### Scenario: Failed task keeps its reason
- **WHEN** a notification for a task has status failed and a summary
- **THEN** the list shows the task as failed and keeps the summary

#### Scenario: Update for a task never started
- **WHEN** a progress or update message names a task id the host has not seen start
- **THEN** the list is unchanged

### Requirement: A background task is named after the sub-agent that runs it
The host SHALL name a task by the `subagent_type` input of the tool call that started it, matched through the task's tool-use id. When the task has no such call, the host SHALL use the task's type, and when that is missing, its description. The host SHALL keep the SDK's description next to the name.

#### Scenario: Sub-agent task named by its type
- **WHEN** Claude calls the Agent tool with `subagent_type` "test-runner" and the SDK then reports a task whose tool-use id is that call's id
- **THEN** the task is named "test-runner" and keeps its description

#### Scenario: Task without an Agent call
- **WHEN** the SDK reports a task with no matching Agent tool call and with task type "local_bash"
- **THEN** the task is named "local_bash"

#### Scenario: No type at all
- **WHEN** a started task has no matching call and no task type
- **THEN** the task is named by its description

### Requirement: The task list holds at most 20 tasks and keeps finished ones
The host SHALL list at most 20 background tasks per session (a design choice, not an SDK limit), and finished tasks SHALL stay until the session ends. When a 21st task starts, the host SHALL remove the oldest done task, or else the oldest failed task. When all 20 are running or waiting, it SHALL leave the new one out and report how many it left out, counting down as they end.

#### Scenario: Finished tasks stay
- **WHEN** a task finishes and the session keeps running for another hour
- **THEN** the task is still in the list, marked done

#### Scenario: Oldest done task makes room
- **WHEN** 20 tasks are listed, three of them done, and a 21st task starts
- **THEN** the oldest done task is removed and the new task is listed

#### Scenario: Failed tasks removed last
- **WHEN** 20 tasks are listed, one failed and the rest running, and a 21st task starts
- **THEN** the failed task is removed and the new task is listed

#### Scenario: All 20 still active
- **WHEN** 20 tasks are listed and all are running or waiting, and a 21st starts
- **THEN** the 21st is not listed, the left-out count is 1, and it returns to 0 when that task ends

### Requirement: Tasks that have not finished when a session ends are marked unfinished
When a portal session ends, whether the user ended it or it crashed, the host SHALL mark every task that is running or waiting as unfinished and SHALL keep the whole list for as long as the session stays listed. An unfinished task SHALL NOT be counted as running or waiting.

#### Scenario: Session ended with a task running
- **WHEN** a session with one running task is ended
- **THEN** the task is marked unfinished and the final task list is sent to every viewer before the exit

#### Scenario: Done tasks unchanged
- **WHEN** the session ends while one task is done and one is running
- **THEN** the done task stays done and only the running task is marked unfinished

### Requirement: A viewer receives the task list when it connects and when it changes
The host SHALL send the full task list to a viewer as a `tasks` frame straight after the status frame when the viewer connects, even when the session is idle and no events are replayed, and SHALL send it again to every viewer whenever a task is added, changes state, changes its last tool or summary, is removed, or is marked unfinished. A frame SHALL carry every listed task in the order they started and the count of tasks left out. The server's relay SHALL pass the frame to the browser unchanged.

#### Scenario: Reconnect after an earlier turn
- **WHEN** a task started in a turn that finished before the viewer connected, and a viewer opens the session
- **THEN** the viewer receives that task in its first `tasks` frame

#### Scenario: Change while watching
- **WHEN** a viewer is connected and a task changes from running to done
- **THEN** the viewer receives a new `tasks` frame with that task done

#### Scenario: Session without tasks
- **WHEN** a viewer connects to a session that has never run a background task
- **THEN** the viewer receives a `tasks` frame with an empty list

#### Scenario: Older page ignores the frame
- **WHEN** a page that does not know the `tasks` frame receives one
- **THEN** it ignores it and keeps working

### Requirement: The session view shows a bar of the session's background tasks
While the session has at least one task, the view SHALL show above the conversation a bar reading "N background tasks" ("1 background task" for one), then a count per state in the order failed, running, waiting, done, with zero counts left out. After the session ended, the bar SHALL show unfinished tasks in place of running and waiting. The bar SHALL open and close a task list at every width, and a failed state SHALL show a cross and its word.

#### Scenario: Counts per state
- **WHEN** a session has one failed, one running and one done task
- **THEN** the bar reads "3 background tasks" with "1 failed", "1 running" and "1 done", and no waiting count

#### Scenario: No tasks
- **WHEN** a session has no tasks
- **THEN** no bar is shown

#### Scenario: Bar after the session ended
- **WHEN** a session ended with two running tasks and one done task
- **THEN** the bar reads "3 background tasks" with "2 unfinished" and "1 done"

#### Scenario: Counts follow the host
- **WHEN** a running task finishes while the page is open
- **THEN** the bar's counts change without a reload

### Requirement: The task list shows Main first and then the tasks in start order
The task list the bar opens SHALL show a row "Main" for the session's own conversation first, then each listed task in the order it started, newest last. Each task row SHALL show the name, the time it started, its state word and its description, and a failed task SHALL show a cross and "Failed". A task marked unfinished SHALL show "Unfinished". In this change the rows are read-only: picking a row does nothing.

#### Scenario: Order of rows
- **WHEN** tasks started in the order test-runner, general-purpose, task-applier
- **THEN** the list shows Main, test-runner, general-purpose, task-applier

#### Scenario: Left-out tasks
- **WHEN** the host reports that one running task was left out of the list
- **THEN** the list ends with a line saying that one more task is running and not listed

### Requirement: A background task can be opened in a task view
Picking a task in the task list SHALL replace the main conversation with a task view. It SHALL show the line "Viewing <task name>, a background task", the task's output, and a "Back to main" button that returns to the main conversation. A phone SHALL list the tasks in a sheet titled "Tasks in this session".

#### Scenario: Open a task
- **WHEN** a viewer picks the task "test-runner" in the task list
- **THEN** the page shows "Viewing test-runner, a background task" and that task's output
- **AND** a "Back to main" button is shown

#### Scenario: Go back to main
- **WHEN** a viewer presses "Back to main" in a task view
- **THEN** the main conversation is shown again, at the place it was left

#### Scenario: Pick a task on a phone
- **WHEN** a viewer on a phone opens "Tasks in this session" and picks a task
- **THEN** the sheet closes and the task view is shown

#### Scenario: A finished task stays until opened
- **WHEN** a task has finished or failed and the viewer has not opened it
- **THEN** it stays in the task list for the rest of the session

### Requirement: The message box is hidden while a task is viewed
While a task view is open, the view SHALL hide the message box and the quick replies and SHALL show the line "Tasks report back to the main conversation. Go back to main to message Claude." with a "Back to main" button. Nothing typed in the main message box SHALL be lost by opening and leaving a task view.

#### Scenario: Message box hidden in a task view
- **WHEN** a viewer opens a task view
- **THEN** no message box is shown
- **AND** the line "Tasks report back to the main conversation. Go back to main to message Claude." is shown

#### Scenario: Draft kept
- **WHEN** a viewer has typed text in the message box, opens a task view and goes back to main
- **THEN** the typed text is still in the message box

### Requirement: A task view shows the task's output
A task view SHALL show the output of that task and SHALL update it while the task runs. The output SHALL come from the task's own output file when the host can read it, and otherwise from the progress lines the session received for that task. It SHALL say "No output yet" when there is none, and SHALL say so when the output is cut at the size cap.

#### Scenario: Output of a running task updates
- **WHEN** a viewer has a running task open and the task makes progress
- **THEN** the newest output appears without a reload

#### Scenario: No output yet
- **WHEN** a viewer opens a task that has produced no output
- **THEN** the view says "No output yet"

#### Scenario: Large output is cut
- **WHEN** a task's output is larger than the size cap
- **THEN** the view shows the newest part and says that earlier output is not shown

#### Scenario: Only a listed task's output is served
- **WHEN** a request asks for the output of a task id that is not in the session's task list
- **THEN** the server answers that the task was not found and reads no file

#### Scenario: A path outside the task is never read
- **WHEN** a task's output file path is not a file the SDK reported for that task
- **THEN** the server does not read it

### Requirement: A running or waiting task can be ended from its task view
While a task view is open, a task whose state is running or waiting SHALL show an "End task" button in the status line. Pressing it SHALL send an `end_task` frame, and the host SHALL ask the SDK to stop that task. The task SHALL change to an ended state only when the SDK reports a terminal status for it. A finished or failed task SHALL show no End task button, and ending a task SHALL NOT end the session.

#### Scenario: End a running task
- **WHEN** a viewer presses "End task" on a running task
- **THEN** the host asks the SDK to stop that task
- **AND** the button reads "Ending..." until the SDK reports the task's terminal status
- **AND** the session keeps running

#### Scenario: Waiting task
- **WHEN** a viewer opens a task that is waiting
- **THEN** "End task" is shown

#### Scenario: Finished task has no End task
- **WHEN** a viewer opens a task that is done or failed
- **THEN** no "End task" button is shown

#### Scenario: Unknown task
- **WHEN** an `end_task` frame names a task id that is not running
- **THEN** the host sends an error frame and changes no task

#### Scenario: The SDK refuses
- **WHEN** the SDK call to stop a task fails
- **THEN** the viewer sees an error line and the task keeps its state

### Requirement: A failed task shows why it failed
A task that failed SHALL show a cross and the word "Failed" in the task list and in the task view. The task view SHALL show the error text the SDK gave for that task, taken from its terminal message, and SHALL show no error line when the SDK gave none.

#### Scenario: Failed task
- **WHEN** a viewer opens a task that failed
- **THEN** a cross and "Failed" are shown with the error text
- **AND** no "End task" button is shown

#### Scenario: Failed without a message
- **WHEN** a task failed and the SDK gave no error text
- **THEN** the task view shows "Failed" and no error line

### Requirement: Task views are read-only after the session ends
When a session has ended or crashed, its task views SHALL stay readable with the output the host still holds. A task that was running or waiting when the session ended SHALL show "Unfinished" and SHALL show no "End task" button. The message box remains replaced by the Resume bar when the viewer goes back to main.

#### Scenario: Open a task after the session ended
- **WHEN** a viewer opens a task view on an ended session
- **THEN** the output the host holds is shown
- **AND** a task that was running shows "Unfinished" and no "End task" button

#### Scenario: Session ends while a task is viewed
- **WHEN** the session ends while a viewer has a running task open
- **THEN** the task changes to "Unfinished" and its End task button disappears

### Requirement: A task's output has its own read route
The app SHALL offer `GET /api/terminals/{session_id}/tasks/{task_id}/output`, behind the same bearer token and device checks as the other terminal routes. It SHALL return the task's output text, whether it was cut, and which source it came from (the output file or the progress lines). The output SHALL be capped at 200 KB, keeping the newest part. The route SHALL answer 404 for an unknown session or task, and SHALL NOT write any output text to logs.

#### Scenario: Output returned
- **WHEN** an allowed caller asks for the output of a listed task
- **THEN** the response holds the text, a `truncated` flag and a `source`

#### Scenario: Unknown task
- **WHEN** a caller asks for a task id that is not in the session's list
- **THEN** the response is 404

#### Scenario: Not allowed
- **WHEN** a caller without the token or device proof asks for the output
- **THEN** the request is refused as for any other terminal route

#### Scenario: Logs hold no output
- **WHEN** the route serves a task's output
- **THEN** the log line holds the session id, the task id, the source and the size, and no output text

### Requirement: The session host SHALL send a heartbeat frame to every attached viewer
The terminal session host SHALL send a frame of type `heartbeat` to each attached viewer every 2 seconds in which it sent that viewer no other frame, so that a viewer can tell a quiet session from a lost link. The relay SHALL pass it to the browser unchanged. A page SHALL treat any frame, including a heartbeat, as proof that the link is alive, and SHALL ignore a heartbeat otherwise.

#### Scenario: An idle session still sends frames
- **WHEN** a session is idle and a viewer is attached for 7 seconds with no event
- **THEN** the viewer receives at least three `heartbeat` frames

#### Scenario: A busy session needs no heartbeat
- **WHEN** a viewer receives an event every second
- **THEN** the host sends it no `heartbeat` frame

### Requirement: The page SHALL show "Reconnecting..." when no frame arrives for 5 seconds
While a session's socket has been open and the page then receives no frame of any kind for 5 seconds, or the socket closes without a reason from the server, the session view SHALL show a bar reading "Reconnecting…" with the line "Claude keeps working on the PC meanwhile." The page SHALL start trying to open a new socket at once, and SHALL repeat the attempt every 15 seconds until it succeeds or the unreachable state is left by Retry. The conversation and the message box SHALL stay on screen.

#### Scenario: The link goes quiet
- **WHEN** a session view is open and 5 seconds pass with no frame
- **THEN** the view shows "Reconnecting…" and "Claude keeps working on the PC meanwhile."

#### Scenario: The socket drops without a reason
- **WHEN** the socket closes and no `closed` or `exit` frame came before it
- **THEN** the view shows "Reconnecting…" after the 5 seconds, and an attempt to reconnect has already begun

#### Scenario: The server ends the link on purpose
- **WHEN** the page receives a `closed` frame (a revoked device, or Remote mode turned off) or an `exit` frame
- **THEN** the page does not reconnect and shows the existing disconnected or ended notice

### Requirement: The page SHALL show "Can't reach this PC" after 60 seconds without a frame
When the page has received no frame for 60 seconds, the session view SHALL replace the reconnecting bar with a panel reading "Can't reach this PC" and the line "It may be asleep or turned off. Your sessions keep their history, and anything running there carries on.", SHALL show the status word "Offline" and "Last seen HH:MM" in the header line, and SHALL show a "Retry" button. The conversation SHALL stay on screen.

#### Scenario: A minute with no frame
- **WHEN** 60 seconds pass with no frame and the last frame arrived at 14:31
- **THEN** the view shows "Can't reach this PC", "Last seen 14:31", the word "Offline" and a "Retry" button

#### Scenario: Last seen is the browser's own clock
- **WHEN** the panel shows "Last seen 14:31"
- **THEN** 14:31 is the time the page last received a frame, and no backend field supplies it

#### Scenario: Retry now
- **WHEN** the user presses "Retry" while the view shows "Can't reach this PC"
- **THEN** the page opens a new socket at once without waiting for the 15-second repeat

#### Scenario: Retry button
- **WHEN** the panel is showing
- **THEN** "Retry" opens a new socket at once, and the page keeps trying every 15 seconds without it

#### Scenario: Automatic retry
- **WHEN** the view shows "Can't reach this PC" and 15 seconds pass since the last attempt
- **THEN** the page tries again and shows the same panel if it fails

### Requirement: The page SHALL show "Reconnected. Caught up." when the link returns
When a new socket opens after the page showed "Reconnecting…" or "Can't reach this PC", the page SHALL reload the session's saved conversation, add the events the host replays, and then show a bar reading "Reconnected. Caught up." for 3 seconds before removing it. Entries written while the page was away SHALL appear once. The user's own messages and unsent draft SHALL stay as they were.

#### Scenario: Back after a short break
- **WHEN** the page showed "Reconnecting…" and a new socket opens and its first status frame arrives
- **THEN** the view shows "Reconnected. Caught up." and removes it after 3 seconds

#### Scenario: Back after a long break
- **WHEN** the page showed "Can't reach this PC" and Claude wrote two replies meanwhile, and the link returns
- **THEN** both replies are in the conversation once, and the view shows "Reconnected. Caught up."

### Requirement: The unreachable state SHALL be separate from the server banner
The "Reconnecting…" bar and the "Can't reach this PC" panel SHALL be driven only by the frames of this session's socket. The banner that says "Can't reach the server. What you see may be out of date." SHALL stay driven only by the failing queries on screen. Neither SHALL read or change the other's state, and each SHALL clear by its own signal.

#### Scenario: Only the socket is lost
- **WHEN** the session list still refreshes but this session's socket is silent for 60 seconds
- **THEN** the view shows "Can't reach this PC" and no server banner

#### Scenario: Only the queries fail
- **WHEN** the session list fails to refresh but this session's socket keeps receiving frames
- **THEN** the server banner shows and the view shows no reconnecting bar

### Requirement: The session host SHALL acknowledge each message it accepts from a viewer
A `send` frame from a viewer SHALL carry an id chosen by the viewer. The host SHALL answer with an acknowledgement naming that id once Claude accepted the message, or with an error naming that id when it did not. The host SHALL NOT deliver a message whose id it already accepted; it SHALL acknowledge it again. A `send` frame without an id SHALL still be delivered, unacknowledged.

#### Scenario: An accepted message is acknowledged
- **WHEN** a viewer sends a message with id "m1" and Claude accepts it
- **THEN** the viewer receives an acknowledgement for "m1" and Claude receives the message once

#### Scenario: A message Claude did not accept
- **WHEN** a viewer sends a message with id "m2" and Claude does not accept it
- **THEN** the viewer receives an error naming "m2" and no acknowledgement for it

#### Scenario: A retry is not delivered twice
- **WHEN** a viewer sends the message with id "m1" again after Claude already accepted it
- **THEN** Claude does not receive the message a second time and the viewer receives an acknowledgement for "m1"

#### Scenario: A viewer that sends no id
- **WHEN** a viewer sends a message with no id
- **THEN** Claude receives it and no acknowledgement is sent

### Requirement: A message that is not acknowledged SHALL be shown as not sent, and SHALL be retryable without loss
A sent message SHALL show as pending until acknowledged. When the connection drops, or no acknowledgement arrives in time, the message SHALL stay in the conversation marked "Not sent. The connection dropped." with "Try again" and "Copy text". "Try again" SHALL resend it with the same id; "Copy text" SHALL copy its text. A failed message SHALL NOT show as delivered and SHALL NOT be discarded while the page is open. The text in the message box SHALL NOT be cleared by a failed send.

#### Scenario: The connection drops before the acknowledgement
- **WHEN** the user sends "Yes, commit them with a clear message." and the connection drops before it is acknowledged
- **THEN** the message stays in the conversation with "Not sent. The connection dropped.", "Try again" and "Copy text"

#### Scenario: Try again after the connection returns
- **WHEN** the connection is back and the user taps "Try again" on a not-sent message
- **THEN** the message is sent again with the same id, shown as pending, and shown as sent once acknowledged

#### Scenario: Copy text
- **WHEN** the user taps "Copy text" on a not-sent message
- **THEN** the message's full text is on the clipboard

#### Scenario: The draft is kept
- **WHEN** the user has started typing the next message while an earlier one shows as not sent
- **THEN** the text in the message box is unchanged

#### Scenario: The host reports it could not pass the message on
- **WHEN** the host answers a message with an error naming it
- **THEN** the message is shown as not sent with "Try again" and "Copy text", and the error's reason is shown with it

### Requirement: Permission buttons SHALL be disabled with "Reconnect to answer" while the PC cannot be reached
While the view cannot reach the session, a pending permission card SHALL stay visible, its Deny, Allow and "Always allow" controls SHALL be disabled, and the card SHALL say "Reconnect to answer". When the connection returns, the controls SHALL be enabled again if the request is still pending, or the card SHALL show "Answered elsewhere" if it was answered meanwhile.

#### Scenario: The connection is lost while a card is open
- **WHEN** a permission card is showing and the view loses its connection to the session
- **THEN** the card stays, Deny, Allow and "Always allow" are disabled, and the card says "Reconnect to answer"

#### Scenario: The connection returns with the request still pending
- **WHEN** the connection returns and the request has not been answered
- **THEN** the controls are enabled and "Reconnect to answer" is gone

#### Scenario: The request was answered during the outage
- **WHEN** the connection returns and the request was answered in the Live list meanwhile
- **THEN** the card shows "Answered elsewhere" and has no controls

### Requirement: A portal session SHALL record the commit its folder was at when it started
When a portal session starts, whether new or resumed, the app SHALL record the commit that HEAD pointed to in the session's folder. This commit is the baseline for the session's changes. A folder that is not a git work tree, has no commit yet, or fails to answer SHALL leave the baseline empty and SHALL NOT stop the session from starting.

#### Scenario: New session in a git folder
- **WHEN** a session starts in a folder whose HEAD is commit A
- **THEN** the session's baseline is commit A and stays A even after Claude commits

#### Scenario: Resume takes a fresh baseline
- **WHEN** a session is resumed and the folder's HEAD is now commit B
- **THEN** the resumed session's baseline is commit B

#### Scenario: Folder without a baseline
- **WHEN** a session starts in a folder that is not a git work tree or has no commits
- **THEN** the session starts normally with no baseline

### Requirement: A route SHALL list the files a session changed
The app SHALL offer a route that returns, for one portal session, the files changed between its baseline commit and the working tree, staged, unstaged and untracked files included. Each entry SHALL carry the path relative to the folder, lines added, lines deleted, whether the file is binary, and `committed`. A file SHALL be `committed` when it differs between the baseline and the folder's current HEAD. The route SHALL ask for the same caller proof as the other terminal routes.

#### Scenario: Edited and committed file
- **WHEN** Claude edits `a.txt` and commits it, and edits `b.txt` without committing
- **THEN** the list holds both files, `a.txt` with `committed` true and `b.txt` with `committed` false

#### Scenario: New untracked file
- **WHEN** Claude creates `new.txt` that git does not track yet
- **THEN** the list holds `new.txt` with all its lines counted as added and `committed` false

#### Scenario: Binary file
- **WHEN** a changed file is binary
- **THEN** its entry is marked binary and carries no line counts

#### Scenario: Another device without proof
- **WHEN** a device that is not paired, or has not proven its key, asks for the list
- **THEN** the request is refused with 403 and nothing is returned

#### Scenario: Unknown session
- **WHEN** the session id names no portal session
- **THEN** the route answers 404

### Requirement: A route SHALL return one file's diff as numbered lines
The app SHALL offer a route that returns the diff of one changed file from the session's baseline to the working tree. The request SHALL name the file by its path as listed. The server SHALL refuse a path that is not in the session's current changed-file list. The answer SHALL be hunks of lines, each with a kind (context, added or removed), its line number in the old file and in the new file where they exist, and its text.

#### Scenario: Diff of an edit
- **WHEN** a listed file had one line replaced
- **THEN** the answer holds the removed line with its old number, the added line with its new number, and surrounding context lines with both numbers

#### Scenario: Path not in the list
- **WHEN** the request names a path that is not a changed file of that session, including `../` paths and absolute paths
- **THEN** the route answers 404 and reads nothing from disk

#### Scenario: Binary file
- **WHEN** the file is binary
- **THEN** the answer says it is binary and holds no lines

### Requirement: The changes routes SHALL bound their work and keep content out of logs
Each change route SHALL stop git after 5 seconds. The file list SHALL hold at most 200 files and SHALL say when it was cut. One diff SHALL hold at most 2,000 lines and 256 KB and SHALL say when it was cut. The server SHALL NOT write file contents, diffs or full folder paths to its logs; a log line MAY name the folder's last name, counts and timings.

#### Scenario: Too many files
- **WHEN** a session changed 300 files
- **THEN** the list holds 200 entries and `truncated` is true

#### Scenario: Very large diff
- **WHEN** one file's diff is longer than the cap
- **THEN** the answer holds the first lines within the cap and `truncated` is true

#### Scenario: A git call times out
- **WHEN** git does not finish in 5 seconds
- **THEN** the route answers "Files unavailable" with reason `git_failed` and the list of terminal sessions is unaffected

### Requirement: The changes routes SHALL answer "Files unavailable" with a reason
When the changes cannot be read, the routes SHALL answer successfully with `available` false and one reason: `folder_missing` (the session's folder no longer exists), `not_a_repository` (it is not a git work tree), `no_baseline` (no commit was recorded) or `git_failed` (git failed or timed out). They SHALL NOT answer with a server error for these cases.

#### Scenario: Folder removed
- **WHEN** a session's folder has been deleted
- **THEN** the file list answers `available` false with reason `folder_missing`

#### Scenario: Session started before the baseline existed
- **WHEN** a session has no recorded baseline
- **THEN** the file list answers `available` false with reason `no_baseline`

#### Scenario: Ended session still readable
- **WHEN** a session has ended but its folder still exists and the host still holds its record
- **THEN** the routes still return its changes

### Requirement: An open session has Chat and Changes tabs
The open session SHALL offer two tabs, "Chat" and "Changes", on every screen width. "Chat" SHALL show the conversation and the message box. "Changes" SHALL show the files the session has changed. The Changes tab SHALL carry a badge with the number of changed files, left out when that number is zero. A session SHALL open on Chat, except on the desktop width, where it opens on Split.

#### Scenario: Switch to Changes on a phone
- **WHEN** a session has changed three files and the user taps "Changes"
- **THEN** the view shows the file list and the Changes tab's badge reads 3

#### Scenario: Badge hidden without changes
- **WHEN** a session has changed no files
- **THEN** the Changes tab shows no badge

#### Scenario: Leaving a task view
- **WHEN** the user is viewing a background task and taps "Changes"
- **THEN** the page leaves the task view and shows the changes of the session

### Requirement: The Changes tab shows each changed file as a diff
The Changes tab SHALL show a summary line "N files changed, +A -D" ("1 file changed" for one) and, below it, one entry per changed file. Each entry SHALL show the file's path, its added and deleted line counts, whether the change is committed ("Committed" or "Not committed"), and the file's diff with line numbers, added lines marked "+" and deleted lines marked "-". An entry SHALL be open when first shown and the user SHALL be able to close and open it.

#### Scenario: Two files changed
- **WHEN** the session has changed `src/app.py` (3 lines added, 1 deleted, not committed) and `README.md` (2 added, committed)
- **THEN** the summary reads "2 files changed, +5 -1" and each file shows its path, counts, committed label and diff with line numbers

#### Scenario: Close a file
- **WHEN** the user closes an open file entry
- **THEN** its diff is hidden and its path, counts and label stay visible

### Requirement: A file with no diff to show is explained
A changed file that the server reports as binary or too large to show SHALL have its diff replaced by a one-line explanation, and its path, counts and committed label SHALL still show.

#### Scenario: Binary file
- **WHEN** a changed file is reported as binary
- **THEN** its entry shows a one-line "no diff to show" explanation instead of a diff

#### Scenario: Too large
- **WHEN** a changed file's diff is over the server's size cap
- **THEN** its entry shows a one-line explanation that the diff is too large to show

### Requirement: The Changes tab explains an empty or unavailable list
When the session has changed no files the Changes tab SHALL show "No changes yet" and "Files Claude edits will show up here as a diff." When the changes route reports that the session's files are unavailable (`available: false`, for any reason, including a session that has no recorded starting commit), the tab SHALL show "Files unavailable" and no file list. When the route fails for another reason the tab SHALL show a one-sentence error with a "Try again" button.

#### Scenario: No changes yet
- **WHEN** the user opens Changes on a session that has not edited anything
- **THEN** the tab shows "No changes yet" and "Files Claude edits will show up here as a diff."

#### Scenario: Files unavailable
- **WHEN** the changes route answers `available: false` because the session's folder is gone
- **THEN** the tab shows "Files unavailable" and no diffs

#### Scenario: Request failed
- **WHEN** the changes request fails
- **THEN** the tab shows a one-sentence error and "Try again" requests the changes again

### Requirement: Ask Claude from a changed file
Each changed file in the Changes tab SHALL have an "Ask Claude" button while the session accepts messages. Pressing it SHALL switch to Chat (in Split, the message box is already beside the changes) and SHALL put "About <path>: " in the message box with the cursor at its end. A draft already in the box SHALL be kept: the new text is added on a new line after it. The button SHALL NOT show when the session has ended or its message box is replaced by a Resume bar.

#### Scenario: Empty box
- **WHEN** the user presses "Ask Claude" on `src/app.py` with an empty message box
- **THEN** Chat shows and the box holds "About src/app.py: "

#### Scenario: Draft kept
- **WHEN** the box holds "Please also" and the user presses "Ask Claude" on `src/app.py`
- **THEN** the box holds "Please also" followed on a new line by "About src/app.py: "

#### Scenario: Ended session
- **WHEN** the session has ended
- **THEN** the file entries show no "Ask Claude" button

### Requirement: Split shows Chat and Changes side by side on the desktop
On the desktop width (1024 px and wider), a third tab "Split" SHALL show Chat and Changes side by side, with Chat on the left and the Changes column on the right. On narrower widths no Split tab SHALL show, and a session that was in Split when the window narrowed SHALL show Chat.

#### Scenario: Split on a wide window
- **WHEN** the window is 1280 px wide and the user opens a session
- **THEN** the tabs read "Chat", "Split" and "Changes", Split is selected, and the conversation and the changes show together

#### Scenario: Narrow window has no Split
- **WHEN** the window is 800 px wide
- **THEN** only "Chat" and "Changes" show

#### Scenario: Window narrows in Split
- **WHEN** the view is in Split and the window is made narrower than 1024 px
- **THEN** the view shows Chat

### Requirement: The Changes list stays current
While a session is open and not ended, the changed-file list SHALL be refreshed when an edit tool call in the conversation returns its result, when the session goes from Working to Idle, and every 10 seconds while the Changes tab or Split is showing. Opening Changes SHALL show the latest list, not one cached from before. A refresh SHALL NOT close a file entry the user opened or closed.

#### Scenario: Edit appears
- **WHEN** Claude edits a file while the Changes tab is showing
- **THEN** the file appears in the list or its counts update within a few seconds, without the user reloading

#### Scenario: Open entry kept
- **WHEN** the user has closed a file entry and the list refreshes
- **THEN** that entry stays closed

### Requirement: The host SHALL detect that a session's folder is gone
The terminal host SHALL check whether a portal session's working folder still exists when a viewer connects, on each host heartbeat while the session runs, and when the session exits. The session record and the status frame SHALL carry `folder_missing`, true when the folder does not exist. For a running session the flag SHALL stay true once set. For an exited session it SHALL be checked again on each connect, so a recreated folder clears it.

#### Scenario: Folder removed while the session runs
- **WHEN** a running session's folder is deleted and the next heartbeat check runs
- **THEN** the status frame sent to every viewer reports `folder_missing` as true

#### Scenario: Viewer connects after the folder is gone
- **WHEN** a viewer connects to a session whose folder no longer exists
- **THEN** the first status frame it receives reports `folder_missing` as true

#### Scenario: Folder exists
- **WHEN** the session's folder exists
- **THEN** `folder_missing` is false

#### Scenario: Exited session whose folder comes back
- **WHEN** an exited session's folder is recreated and a viewer connects
- **THEN** `folder_missing` is false

### Requirement: A session whose folder is gone SHALL be read-only
While `folder_missing` is true, the host SHALL refuse a `send`, a `set_mode` and an `end_task` for the session and SHALL answer with an error frame naming the removed folder. The session SHALL keep running until it is ended, so End session still works and still frees its slot. Its tasks that were running or waiting SHALL be reported as Unfinished and SHALL offer no End task control. The page SHALL replace the message box with the missing-folder panel and SHALL NOT show a disabled box.

#### Scenario: Message sent to a session with no folder
- **WHEN** a viewer sends a message to a running session whose folder is gone
- **THEN** nothing reaches Claude Code and the viewer receives an error frame saying the folder was removed

#### Scenario: Ending the session
- **WHEN** the user ends a session whose folder is gone
- **THEN** it ends as any other session does and no longer counts toward the running limit

#### Scenario: Tasks marked Unfinished
- **WHEN** the session has a running task and its folder is found missing
- **THEN** the task list shows that task as "Unfinished" with no End task control

### Requirement: The view SHALL explain a missing folder and offer Start fresh
For a session whose `folder_missing` is true, the header SHALL show a "Worktree missing" chip in place of the Worktree chip when the session ran in a worktree, and a "Folder missing" chip otherwise. Above the conversation the view SHALL show the heading "The folder this session worked in was removed", an explanation, and the button "Start fresh in the project folder". The conversation SHALL stay readable.

#### Scenario: Worktree session loses its worktree
- **WHEN** the user opens a session that ran in a worktree whose folder was removed
- **THEN** the header shows the "Worktree missing" chip, the explanation and the "Start fresh in the project folder" button appear, and the conversation is readable with no message box

#### Scenario: Project folder session loses its folder
- **WHEN** the user opens a session that ran in a project folder that was removed
- **THEN** the header shows the "Folder missing" chip and the explanation appears

#### Scenario: Ended session whose folder is gone
- **WHEN** the user opens an ended session whose folder is gone
- **THEN** the missing-folder panel replaces the Resume bar and no Resume button is offered

#### Scenario: Explanation text
- **WHEN** the panel is shown
- **THEN** its text reads "It can't continue there. Starting fresh opens a new empty session in the project folder; this conversation stays here, read-only. Tasks that ran there show "Unfinished". The Changes tab shows "Files unavailable"."

#### Scenario: Phone
- **WHEN** the user opens such a session on a phone
- **THEN** the same heading, text and button appear above the conversation and the chip replaces the worktree name in the header's second line

#### Scenario: Changes tab
- **WHEN** the user opens the Changes tab of a session whose folder is gone
- **THEN** it shows "Files unavailable" in place of the file list

### Requirement: Start fresh SHALL open a new empty session in the project folder
`POST /api/terminals/{id}/start-fresh` SHALL start a new session, with a new Claude Code session id and no resume, in the listed project that contains the missing session's folder. The request SHALL carry no path: the server SHALL take the folder from the session's own record, as Resume does. The new session SHALL use the default permission mode and SHALL count toward the running limit. The old session SHALL stay unchanged and read-only.

#### Scenario: Start fresh from a missing worktree
- **WHEN** the user presses "Start fresh in the project folder" on a session whose worktree was removed
- **THEN** a new empty session starts in that worktree's project folder, the page opens it, and the old session stays in the list, read-only

#### Scenario: Project folder also gone
- **WHEN** the project folder that contained the removed worktree no longer exists either
- **THEN** the request is refused with the text "That folder no longer exists" and nothing starts, and the panel shows that text instead of the button

#### Scenario: Folder not in a listed project
- **WHEN** the missing session's folder is not inside a listed project
- **THEN** the request is refused and nothing starts

#### Scenario: Limit reached
- **WHEN** as many portal sessions run as the limit allows and the user presses Start fresh
- **THEN** the request is refused with the limit message and the button is disabled with that sentence

#### Scenario: Another device
- **WHEN** a paired device presses Start fresh
- **THEN** it behaves as on the PC, under the same device-proof checks as every other terminal route

### Requirement: A start in a folder that does not exist SHALL be refused
A start, Continue or Resume whose resolved folder does not exist SHALL be refused with the text "That folder no longer exists" before any Claude Code process is launched. Nothing SHALL be created, and no session row SHALL remain.

#### Scenario: Start in a deleted worktree
- **WHEN** a start request names a target whose folder was deleted after the target list was read
- **THEN** it is refused with "That folder no longer exists" and no process starts

#### Scenario: Resume of a session whose folder is gone
- **WHEN** a Resume request names a session whose recorded folder no longer exists
- **THEN** it is refused with "That folder no longer exists" and the session is opened read-only through its row instead

### Requirement: A failed task SHALL stay visible and openable
A background task that ended in failure SHALL stay in the session's task list until the session ends, shown with a cross, the word "Failed" and its reason, and opening it SHALL show its output. This SHALL hold also when the session's folder is gone and for an ended session.

#### Scenario: Failed task in a session with no folder
- **WHEN** a task failed and the session's folder is then removed
- **THEN** the task still shows "Failed" with its reason, and the user can open it

#### Scenario: Failed task in the bar counts
- **WHEN** one task failed, one is running and one is done
- **THEN** the bar reads "1 failed · 1 running · 1 done"

### Requirement: Rows of the sessions rail SHALL show the same status, tags and Resume as the phone cards
On the desktop and tablet layouts, each row of the sessions rail SHALL be grouped under "Needs you", "Working" and "Idle and ended", and SHALL show the status shape, the name, the age of the last activity, one line of activity, and the model, task-count, branch or worktree, +/- and permission-mode tags under the same rules as a phone card. An ended row SHALL show "Ended, exit code 0" and a quiet Resume button; a crashed row SHALL show "Crashed" with a warning triangle and a Resume button.

#### Scenario: A rail row with tags
- **WHEN** the rail lists a session with model "Opus 5.5", one running task, branch "main" and +1 -1 uncommitted lines
- **THEN** its row shows "Opus 5.5", "1 task", "main", "+1" and "-1"

#### Scenario: An ended rail row
- **WHEN** the rail lists a session that ended with exit code 0
- **THEN** its row is under "Idle and ended", reads "Ended, exit code 0" and has a Resume button

#### Scenario: A crashed rail row
- **WHEN** the rail lists a session that crashed
- **THEN** its row shows a warning triangle and "Crashed", not "Ended"

### Requirement: The phone Terminals list SHALL show "No terminals yet" when there are no sessions
When the list holds no session, the phone list SHALL show "No terminals yet", the sentence "Claude sessions you start here run on this PC. They keep going when you close this page." and a "New session" button. When the running-session limit is reached, the limit banner from the start-limit change SHALL be shown above the groups, or above the empty state, and SHALL NOT hide the list.

#### Scenario: No sessions
- **WHEN** the list route returns no rows on a phone
- **THEN** the page shows "No terminals yet" with its sentence and a "New session" button, and no group headings

#### Scenario: The limit is reached with sessions listed
- **WHEN** the running count equals the limit on a phone
- **THEN** the limit banner is shown above the groups and the groups are still listed
