# browser-terminal Specification

## Purpose

Lets the user start interactive Claude Code sessions from the portal in their listed projects or those projects' worktrees, and see, follow and type into them in the browser as a terminal, on the PC or on a paired device.

## Requirements

### Requirement: Sessions start only in listed projects or their worktrees
The app SHALL offer as start targets only the projects it lists and the worktrees inside those projects' folders. A start request SHALL name a target the server offered and a start mode, never a folder path. The server SHALL resolve the folder from its own current list. A request naming anything else SHALL be refused and start nothing.

#### Scenario: Start in a listed project
- **WHEN** the user picks a listed project and starts a session
- **THEN** an interactive Claude Code session starts with that project's folder as its working directory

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
- **WHEN** a start request names a start mode other than new, continue or resume
- **THEN** the request is refused and no session starts

### Requirement: A portal session is plain interactive Claude Code
A portal session SHALL run the same interactive Claude Code the user runs in a terminal, with the user's own account, global settings, skills, agents, rules, plugins and memories. The browser SHALL show its screen as a terminal and SHALL send the user's keystrokes to it, including control keys, so slash commands, menus and dialogs work as in a terminal.

#### Scenario: Slash command menu works
- **WHEN** the user types `/` in a portal session's terminal
- **THEN** Claude Code's command menu appears in the browser and can be navigated with the arrow keys

#### Scenario: User's global setup is loaded
- **WHEN** a portal session starts
- **THEN** it loads the same global skills, rules and memories a session started in the user's own terminal would

#### Scenario: Terminal resizes with the window
- **WHEN** the browser window showing a terminal is resized
- **THEN** the session's terminal size follows it and Claude Code redraws to fit

### Requirement: Portal sessions are listed and can be followed
The app SHALL list the portal sessions it is running, each with its target, start time, the device that started it, how many viewers it has, and whether it is still running. Several viewers SHALL be able to open one session at once and all SHALL see the same screen. A viewer that opens or reopens a session SHALL first see its recent output.

#### Scenario: Second device follows along
- **WHEN** a session is open on the PC and a paired phone opens the same session
- **THEN** both show the same screen, and output appears on both as it is produced

#### Scenario: Reconnect redraws the screen
- **WHEN** a viewer reloads the page while a session is running
- **THEN** the terminal shows the session's recent output again and keeps updating

#### Scenario: Any viewer can type
- **WHEN** two viewers have a session open and either types
- **THEN** the keystrokes reach the session and both viewers see the result

### Requirement: Portal sessions keep running without a viewer
A portal session SHALL keep running when every viewer disconnects, when a device's browser is closed, and when the app's backend restarts. It SHALL end only when Claude Code exits, when a viewer ends it, or when the machine or the session host stops.

#### Scenario: All viewers leave
- **WHEN** the only viewer of a running session closes the page
- **THEN** the session keeps running and is still listed

#### Scenario: Backend restarts
- **WHEN** the backend restarts while a portal session is running
- **THEN** the session is still running and can be opened again once the backend is back

### Requirement: A viewer can end a portal session
Any viewer allowed to open a session SHALL be able to end it, after confirming. Ending it SHALL stop Claude Code and every process it started. A session that has exited SHALL stay listed as exited, with when it ended, for at least ten minutes and SHALL no longer accept keystrokes.

#### Scenario: End a session
- **WHEN** a viewer ends a session and confirms
- **THEN** Claude Code and its child processes stop and the session is listed as exited

#### Scenario: Claude exits on its own
- **WHEN** the user types `/exit` in a portal session
- **THEN** the session is listed as exited and its terminal stops accepting keystrokes

### Requirement: At most four portal sessions run at once
The app SHALL run at most four portal sessions at the same time. A start request while four are running SHALL be refused with a message saying the limit was reached, and SHALL start nothing.

#### Scenario: Limit reached
- **WHEN** four portal sessions are running and the user starts another
- **THEN** the request is refused with a limit message and no session starts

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
While a portal session runs, its Claude Code session SHALL appear in the Live sessions list like any other, and its control view SHALL offer to open its terminal. Its pending prompts, context and auto-approve SHALL work as for any live session. This SHALL also hold for a portal session started with continue or resume.

#### Scenario: Open terminal from the Live list
- **WHEN** the user opens the control view of a live session that a portal session runs
- **THEN** it offers a button that opens that session's terminal

#### Scenario: Resumed session is still linked
- **WHEN** a portal session started with resume or continue is running
- **THEN** the Live list shows that session with its open-terminal button, and the terminal shows it

#### Scenario: Terminal-started session has no terminal button
- **WHEN** the user opens the control view of a live session started in their own terminal
- **THEN** no open-terminal button is shown, and a resume button is offered instead

### Requirement: Other devices reach portal sessions only while Remote mode is ready
A device other than the machine running the app SHALL be able to list, start, open, type into or end a portal session only while Remote mode is ready and only as a paired device. When Remote mode turns off, every terminal connection from another device SHALL close at once, and the sessions SHALL keep running. The machine's own browser SHALL always have access.

#### Scenario: Remote mode turns off
- **WHEN** a paired phone has a terminal open and Remote mode turns off
- **THEN** the phone's terminal connection closes and the session keeps running on the PC

#### Scenario: Unpaired device refused
- **WHEN** a device with a valid access token but no pairing asks to start or open a session
- **THEN** the request is refused and the device is offered pairing

#### Scenario: PC's own browser
- **WHEN** Remote mode is off and the PC's own browser opens a portal session
- **THEN** the terminal opens

### Requirement: A session can start new, continue or resume
A start request SHALL carry one mode. New SHALL start a fresh Claude Code session. Continue SHALL run `claude --continue` in the chosen folder. Resume SHALL run `claude --resume` there, so that Claude's own session picker appears in the terminal. All three SHALL count toward the four-session limit and SHALL carry the same guard as any portal session.

#### Scenario: Continue the last session in a worktree
- **WHEN** the user picks a worktree, chooses Continue and starts
- **THEN** Claude Code continues that folder's most recent session in a portal terminal

#### Scenario: Resume with Claude's picker
- **WHEN** the user picks a folder, chooses Resume and starts
- **THEN** the terminal shows Claude Code's own session list for that folder and the user can choose one with the keyboard

#### Scenario: Limit applies to every mode
- **WHEN** four portal sessions are running and the user starts one in continue or resume mode
- **THEN** the request is refused with the limit message and nothing starts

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
The Terminals list SHALL show every live Claude Code session, including those started in the user's own terminal, as well as portal sessions. A session that stops being live SHALL stay listed as exited, with when it ended, for at least ten minutes. The app SHALL remember such sessions in memory only, so a backend restart forgets those not run by a portal session. A session without a portal terminal SHALL show no exit code.

#### Scenario: Terminal-started session is listed
- **WHEN** the user starts `claude` in their own terminal
- **THEN** the session appears in the Terminals list as running, marked as started outside the portal

#### Scenario: Ended session stays listed
- **WHEN** a session started in the user's own terminal ends
- **THEN** it stays in the list as exited with its end time for at least ten minutes, then disappears

#### Scenario: Backend restart forgets ended terminal sessions
- **WHEN** the backend restarts after a terminal-started session ended
- **THEN** that session is no longer listed

### Requirement: A listed session can be resumed in the portal
Each exited row, and each running row not run by a portal session, SHALL offer Resume. Resume SHALL start a portal session with `claude --resume <id>` in the folder the session started in. The client SHALL send only the session id. The server SHALL take the folder from the session's recorded history and SHALL refuse a folder that is not a listed project, one of its worktrees, or inside one of them.

#### Scenario: Resume an ended session in its worktree
- **WHEN** the user chooses Resume on an exited session that ran in a listed project's worktree
- **THEN** a portal session starts with `claude --resume <id>` in that worktree's folder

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
- **WHEN** four portal sessions are running and the user chooses Resume
- **THEN** the request is refused with the limit message

### Requirement: Resuming a still-running session needs confirmation
When Resume is chosen on a session that is still running outside the portal, the app SHALL warn that both processes would write to the same session and SHALL start the portal session only after the user confirms.

#### Scenario: Warn when the original still runs
- **WHEN** the user chooses Resume on a session that is still running in their own terminal
- **THEN** the app warns that both would write to the same session, and starts it only after the user confirms

#### Scenario: Cancel the warning
- **WHEN** the user cancels the warning
- **THEN** nothing starts

### Requirement: A swipe scrolls a portal terminal on a touch screen
On a touch screen, a vertical swipe on a portal terminal SHALL scroll it as a mouse wheel does on the PC. When the program in the terminal takes mouse input, as Claude Code does, the swipe SHALL reach it as wheel input. Otherwise it SHALL scroll the terminal's own history. A tap SHALL still focus the terminal and SHALL NOT scroll.

#### Scenario: Swipe scrolls Claude Code's conversation
- **WHEN** a phone shows a portal session whose conversation is longer than the screen, and the user swipes down on the terminal
- **THEN** the terminal shows earlier lines of the conversation, and swiping up returns toward the newest lines

#### Scenario: Swipe scrolls the terminal's own history
- **WHEN** the program in a portal terminal does not take mouse input and the terminal holds more lines than fit, and the user swipes down on it
- **THEN** the terminal shows earlier lines from its history

#### Scenario: Tap does not scroll
- **WHEN** the user taps the terminal without moving their finger
- **THEN** the terminal takes focus and the view does not move

### Requirement: The phone's extra keys are Esc, Tab, Ctrl-C and a keyboard button
On a narrow screen, the extra-keys row SHALL hold exactly four controls in one row of a four-column grid, each at least 2.75rem tall: Esc, Tab, Ctrl-C and an icon-only keyboard button named "Type text to send". Esc, Tab and Ctrl-C SHALL each send the bytes a terminal sends for that key. Shift-Tab, the arrow keys, PgUp and PgDn SHALL NOT be offered; swiping the terminal still scrolls it.

#### Scenario: A key sends its bytes
- **WHEN** the user taps Ctrl-C
- **THEN** the session receives the Ctrl-C byte

#### Scenario: Removed keys are absent
- **WHEN** a portal terminal is shown on a phone
- **THEN** no Shift-Tab, arrow, PgUp or PgDn key is shown

### Requirement: A phone can type into a portal terminal through a text dialog
On a narrow screen, the keyboard button SHALL open a modal dialog titled "Send text to the terminal" with a multi-line text box, so the user can type or paste with the device's own keyboard, including its suggestions and corrections. The dialog SHALL offer Cancel, Insert and Send. Send SHALL deliver the text (if any) and then Enter to the session as separate input frames; Insert SHALL deliver the text without Enter and do nothing but close when the text is empty; Cancel and Escape SHALL close the dialog without sending. Send and Insert SHALL close the dialog and clear the text; Cancel SHALL keep the text for the next time. Opening the dialog SHALL focus the text box, and closing it SHALL return focus to the keyboard button. Enter in the text box SHALL add a new line. Typing straight into the terminal SHALL still work.

#### Scenario: Send with Enter
- **WHEN** the user types "fix the tests" in the dialog and taps Send
- **THEN** the session receives "fix the tests" followed by Enter, and the dialog closes

#### Scenario: Insert without Enter
- **WHEN** the user types "src/" in the dialog and taps Insert
- **THEN** the session receives "src/" with no Enter after it, and the dialog closes

#### Scenario: Editing in the box does not reach the session
- **WHEN** the user types a word, deletes part of it with Backspace and retypes it before sending
- **THEN** the session receives only the final text, once

#### Scenario: Empty text with Send sends Enter
- **WHEN** the text box is empty and the user taps Send
- **THEN** the session receives Enter alone, so a menu choice can be confirmed

#### Scenario: Empty text with Insert sends nothing
- **WHEN** the text box is empty and the user taps Insert
- **THEN** nothing is sent and the dialog closes

#### Scenario: Cancel keeps the draft
- **WHEN** the user types text, taps Cancel and opens the dialog again
- **THEN** nothing was sent and the text is still in the text box

#### Scenario: Nothing is sent after the session ends
- **WHEN** the session has exited or the viewer was disconnected
- **THEN** the keyboard button is disabled

#### Scenario: Wide screens have no extra keys or dialog
- **WHEN** a portal terminal is shown on a wide screen
- **THEN** no extra-keys row and no text dialog is shown

### Requirement: A session run by two processes stays linked to its portal terminal
When a session runs both in a portal terminal and in another process, its single Live row SHALL be linked to the portal terminal, so its control view offers to open that terminal.

#### Scenario: Continued in the portal while still running in the user's terminal
- **WHEN** a session runs in the user's own terminal and a portal session continues or resumes it
- **THEN** the Live list shows one row for it, and its control view offers the open-terminal button for the portal session

### Requirement: Continuing in a folder with a running session needs confirmation
When the user starts in Continue mode in a folder where a live session is already running, the app SHALL warn that the continued session may be the running one, and that both processes would then write to it. It SHALL start the portal session only after the user confirms. Continue in a folder with no live session SHALL start without a warning.

#### Scenario: Warn when a session runs in the folder
- **WHEN** a live session runs in the chosen folder and the user starts in Continue mode
- **THEN** the app warns that both processes could write to the same session, and starts only after the user confirms

#### Scenario: Cancel the warning
- **WHEN** the user cancels the Continue warning
- **THEN** nothing starts

#### Scenario: No warning without a running session
- **WHEN** no live session runs in the chosen folder and the user starts in Continue mode
- **THEN** the portal session starts at once

#### Scenario: Other modes are not affected
- **WHEN** a live session runs in the chosen folder and the user starts in New or Resume mode
- **THEN** no Continue warning is shown

### Requirement: The terminal view offers auto-approve for its session
The terminal view SHALL offer the auto-approve switch for the Claude session it shows, on the machine running the app and on a paired device allowed to use terminals. The switch SHALL appear only while that session is live, its session id is known, and the app has seen a relayed prompt. It SHALL show the current state, including the device that switched it on, and SHALL show the server's message when a switch is refused.

#### Scenario: Paired phone switches auto-approve on
- **WHEN** a paired phone has a live session's terminal open while Remote mode is ready and the user turns the switch on
- **THEN** auto-approve is on for that session, and the Sessions page on the PC shows it as on, switched on by that phone

#### Scenario: PC uses the switch in the terminal view
- **WHEN** the PC's own browser has a live session's terminal open
- **THEN** the terminal view shows the same auto-approve switch, with the same state as the Sessions page

#### Scenario: Session id not known yet
- **WHEN** a portal session has just started and its Claude session id is not known yet
- **THEN** the terminal view shows no auto-approve switch until it is known

#### Scenario: Session no longer live
- **WHEN** the session shown in the terminal view has exited
- **THEN** no auto-approve switch is shown

#### Scenario: No prompt relayed yet
- **WHEN** no prompt has been relayed since the backend started
- **THEN** the terminal view shows no auto-approve switch

#### Scenario: Switch refused
- **WHEN** the server refuses a switch, for example because Remote mode turned off a moment earlier
- **THEN** the switch keeps its previous state and the terminal view shows the refusal message
