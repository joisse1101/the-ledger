## ADDED Requirements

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

## MODIFIED Requirements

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
