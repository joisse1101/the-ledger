## ADDED Requirements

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
