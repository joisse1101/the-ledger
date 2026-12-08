## ADDED Requirements

### Requirement: The phone session header shows branch and mode and a switch button
On a narrow screen the session header SHALL show a back arrow, the session name, a second line reading `branch · mode`, and a switch button. The switch button SHALL carry a badge with the number of sessions waiting for the user, and its accessible name SHALL be "Switch terminal, N waiting for you", or "Switch terminal" when none wait. The branch SHALL come from the session's live data and SHALL be left out when unknown.

#### Scenario: Sessions are waiting
- **WHEN** a phone shows a session and two other sessions wait for the user
- **THEN** the switch button shows the badge 2 and is named "Switch terminal, 2 waiting for you"

#### Scenario: No session waits
- **WHEN** no session waits for the user
- **THEN** the switch button shows no badge and is named "Switch terminal"

#### Scenario: Branch unknown
- **WHEN** the session has no live data yet
- **THEN** the second line shows only the mode

### Requirement: A strip of chips switches between sessions on a phone
On a narrow screen a one-line strip labelled "Your terminals" SHALL sit below the header with one chip per other listed session. Each chip SHALL show a status dot (needs you, working or idle) and the session name, and the current session's chip SHALL be marked. When not all chips fit, the strip SHALL end with a "…" chip named "N more terminals. Open the terminals list" that opens the Terminals list. The strip SHALL NOT scroll sideways.

#### Scenario: Switch by chip
- **WHEN** the user taps another session's chip
- **THEN** that session's conversation opens

#### Scenario: Too many sessions
- **WHEN** six sessions are listed and only three chips fit
- **THEN** the strip shows three chips and a "…" chip named "3 more terminals. Open the terminals list"

#### Scenario: Status is not colour alone
- **WHEN** chips show sessions that need the user, work and idle
- **THEN** the three dots differ in shape as well as colour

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
On a narrow screen a row labelled "Quick replies" SHALL sit above the message box with the chips Continue, Summarize, Run the tests and "/ Commands". A text chip SHALL put its text in the message box and SHALL NOT send it. The "/ Commands" chip SHALL type the slash. The chips SHALL be disabled while the message box is.

#### Scenario: Chip fills the box
- **WHEN** the user taps "Summarize"
- **THEN** the message box holds "Summarize" and nothing is sent until the user taps Send

#### Scenario: Session ended
- **WHEN** the session has exited
- **THEN** the quick-reply chips are disabled

### Requirement: The phone Terminals list groups sessions into cards
On a narrow screen the Terminals list SHALL group sessions under "Needs you", "Working" and "Idle and ended". Each card SHALL show a status dot, the name, the age of its last activity and one line of what the session is doing or last said. An ended session SHALL show a Resume button.

#### Scenario: Card for a session that needs the user
- **WHEN** a session has a pending permission request
- **THEN** it is listed under "Needs you" with a filled dot and a line such as "Wants to run git commit"

#### Scenario: Ended session
- **WHEN** a session has ended
- **THEN** it is listed under "Idle and ended" with a square dot, "Ended, exit code 0" and a Resume button

### Requirement: List cards use small icon indicators
Each card on the phone Terminals list SHALL show icon indicators for the branch or worktree, +/- line counts, the permission mode and "runs on the PC". Status SHALL be shown by shape as well as colour: a filled dot, a spinning ring, an empty ring and a square for ended.

#### Scenario: No changes yet
- **WHEN** a session's folder has no uncommitted changes
- **THEN** its card shows no +/- tag

#### Scenario: Status shapes differ
- **WHEN** cards show sessions that need the user, work, are idle and have ended
- **THEN** the four dots differ in shape as well as colour

### Requirement: An icon legend explains the list's indicators
The phone Terminals list SHALL have an information button named "What the icons mean" that opens and closes a legend. The legend SHALL list every indicator the cards use with its meaning: the four status dots, branch or worktree, lines added and removed, each permission mode, auto-approve and runs on the PC.

#### Scenario: Open the legend
- **WHEN** the user taps "What the icons mean"
- **THEN** the legend lists each indicator beside its meaning, and the button reports it is expanded

### Requirement: New session opens from a sheet on the phone
On a narrow screen the Terminals list SHALL show a "New session" button that opens a bottom sheet holding the existing start form (project, worktree, start mode) with Cancel and Start. Starting SHALL behave as the start form does today.

#### Scenario: Start from the sheet
- **WHEN** the user opens the sheet, picks a project and taps Start
- **THEN** the session starts and its conversation opens

#### Scenario: Cancel
- **WHEN** the user taps Cancel
- **THEN** the sheet closes and nothing starts

### Requirement: The terminals list reports line counts and mode per session
The terminals list route SHALL include, for each session whose folder is a git work tree, the number of files changed and lines added and removed by uncommitted changes, and SHALL include the permission mode of each portal session. The server SHALL cache the counts per folder and refresh them no more often than every 15 seconds, so listing never runs git on every request. A folder that is not a git work tree, or a git failure, SHALL give no counts and SHALL NOT fail the list.

#### Scenario: Counts are cached
- **WHEN** the list is requested several times within 15 seconds
- **THEN** git is run at most once per folder

#### Scenario: Not a git folder
- **WHEN** a session's folder is not a git work tree
- **THEN** the row has no counts and the list still returns

#### Scenario: Mode in the row
- **WHEN** a portal session runs in Accept edits mode
- **THEN** its row reports that permission mode
