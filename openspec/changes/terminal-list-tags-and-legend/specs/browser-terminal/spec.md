## MODIFIED Requirements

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

## ADDED Requirements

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
