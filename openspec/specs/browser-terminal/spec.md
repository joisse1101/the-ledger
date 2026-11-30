# browser-terminal Specification

## Purpose

Lets the user start interactive Claude Code sessions from the portal in their listed projects or those projects' worktrees, and see, follow and type into them in the browser as a terminal, on the PC or on a paired device.

## Requirements

### Requirement: Sessions start only in listed projects or their worktrees
The app SHALL offer as start targets only the projects it lists and the worktrees inside those projects' folders. A start request SHALL name a target the server offered, never a folder path. The server SHALL resolve the folder from its own current list. A request naming anything else SHALL be refused and start nothing.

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
While a portal session runs, its Claude Code session SHALL appear in the Live sessions list like any other, and its control view SHALL offer to open its terminal. Its pending prompts, context and auto-approve SHALL work as for any live session.

#### Scenario: Open terminal from the Live list
- **WHEN** the user opens the control view of a live session that a portal session runs
- **THEN** it offers a button that opens that session's terminal

#### Scenario: Terminal-started session has no terminal button
- **WHEN** the user opens the control view of a live session started in their own terminal
- **THEN** no open-terminal button is shown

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
