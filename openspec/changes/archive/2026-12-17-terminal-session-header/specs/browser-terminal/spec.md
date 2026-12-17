## ADDED Requirements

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

## MODIFIED Requirements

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
