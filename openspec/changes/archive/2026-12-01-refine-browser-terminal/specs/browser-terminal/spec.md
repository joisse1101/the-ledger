# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
