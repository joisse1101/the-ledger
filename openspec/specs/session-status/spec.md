# session-status Specification

## Purpose

TBD - created by archiving change session-status-model. Update Purpose after archive.

## Requirements

### Requirement: Every session has one typed status
The API SHALL give each live session exactly one status from this set: `working`, `working-in-background`, `needs-you`, `your-turn`, `handed-over`, `ended`, or none when the status cannot be read. The set SHALL be an enumeration; no other string SHALL appear as a session's status. The registry's raw word SHALL be sent separately and SHALL NOT replace the status.

#### Scenario: Registry values map to statuses
- **WHEN** the registry status is `busy`, `shell`, `idle`
- **THEN** the status is `working`, `working-in-background`, `your-turn` respectively

#### Scenario: Unknown value
- **WHEN** the registry status is a word outside the known set, such as `sleeping`
- **THEN** the session has no status and the raw text `sleeping` is still sent separately

#### Scenario: Unreadable registry file
- **WHEN** a session's registry file is missing or unreadable
- **THEN** the session's status is `ended`

### Requirement: Needs you covers prompts and questions
A session SHALL be `needs-you` when the Ledger holds a pending prompt for it or the registry status is `waiting`. Its label SHALL follow the requirement "Needs you wording names the decision".

#### Scenario: Permission prompt
- **WHEN** the registry says `waiting` with `waitingFor` "permission prompt"
- **THEN** the status is `needs-you` and the label starts with "Needs decision"

#### Scenario: Question
- **WHEN** the registry says `waiting` with `waitingFor` "input needed"
- **THEN** the status is `needs-you` and the label is "Asking a question"

#### Scenario: Relay prompt wins
- **WHEN** the registry says `busy` and the Ledger holds a pending prompt for the session
- **THEN** the status is `needs-you`

### Requirement: Statuses have a fixed precedence
When several statuses apply, the first of this order SHALL win: `needs-you`, `working`, `working-in-background`, then `your-turn`. `handed-over` SHALL replace `your-turn` and `ended` only while the session's handover is open, as the requirement "Handed over holds until the handover is replaced or resolved" says.

#### Scenario: Waiting beats working
- **WHEN** a session is `busy` and has a pending prompt
- **THEN** its status is `needs-you`

#### Scenario: Handover does not hide a running turn
- **WHEN** a session with an open handover is `busy`
- **THEN** its status is `working`

### Requirement: Quiet is a warning on running sessions
A session that is `working` or `working-in-background` SHALL carry a Quiet value when neither its transcript nor any of its subagents' transcripts has been modified for at least the Quiet threshold. The value SHALL be the whole minutes since the newest modification and SHALL grow while the silence lasts. Quiet SHALL NOT change the session's status and SHALL NOT apply to any other status. It SHALL be drawn in the warning (amber) colour and never red, and shown as "Quiet for N min".

#### Scenario: Silent for longer than the threshold
- **WHEN** a `working` session's newest transcript change is 32 minutes old and the threshold is 30
- **THEN** its quiet value is 32 and surfaces show "Quiet for 32 min"

#### Scenario: Subagent still writing
- **WHEN** the main transcript is 40 minutes old but a subagent transcript changed 2 minutes ago
- **THEN** the session has no Quiet value

#### Scenario: Not a running status
- **WHEN** a `your-turn` session's transcript is 2 hours old
- **THEN** it has no Quiet value

### Requirement: Nothing in the status set is red
No surface SHALL draw a status or the Quiet warning in the error (red) colour.

#### Scenario: Background shell
- **WHEN** a session's registry status is `shell`
- **THEN** the widget and the Live list show it as working in the background, neither red nor idle

### Requirement: Handed over in the live list
`/api/live` SHALL list running processes only. A running session SHALL be `handed-over` when it is Your turn and has an open handover, and SHALL have its running status otherwise. A session that is no longer running appears in the Timeline and the transcripts list, which SHALL use the same rule, and not in `/api/live`.

#### Scenario: Handed over, then used again
- **WHEN** a handed-over session gets a new prompt
- **THEN** it is Working, and Handed over again when the turn ends while its handover is open

#### Scenario: Process gone
- **WHEN** a handed-over session's process exits
- **THEN** it leaves the Live list, is Handed over in the Timeline and Sessions list, and its handover stays readable

### Requirement: A status that cannot be read has no status
When a live session's registry word is outside the known set, or cannot be read, the session SHALL have no status: the API SHALL send no status value, no surface SHALL draw a badge for it, and the Status filter SHALL count it under All only. The Ledger SHALL NOT invent a status for it.

#### Scenario: Unlisted registry word
- **WHEN** a live session's registry status is `sleeping`
- **THEN** the API returns no typed status for it and the Live list, the widget and the Sessions list show no badge

#### Scenario: Filters
- **WHEN** the Status filter is Ongoing, Handed over or Ended
- **THEN** a session with no status is not listed

### Requirement: Ongoing groups the four active statuses
The Ongoing group SHALL be exactly Working, Working in background, Needs you and Your turn. Handed over and Ended SHALL each be their own group. Every session with a status SHALL be in exactly one of the three groups Ongoing, Handed over and Ended.

#### Scenario: Group membership
- **WHEN** sessions are Working, Needs you, Handed over and Ended
- **THEN** the first two are Ongoing, and the others are Handed over and Ended

### Requirement: Claude calls are blocked while a turn runs or a question waits
The Ledger SHALL offer an action that calls Claude for a session (Summarise, Write handover, Write handover again, Summarise missing notes) only when the session is Your turn, Handed over or Ended. For Working and Working in background the API SHALL refuse it with the reason "A turn is running. Wait until it ends." and for Needs you with "Answer the question first.". For a session with no status it SHALL refuse it with "Status could not be read." The refusal SHALL be made by the API, and a page SHALL show the same reason on the disabled control.

#### Scenario: Turn running
- **WHEN** a session is Working and Write handover is requested
- **THEN** the API refuses with "A turn is running. Wait until it ends." and nothing is called

#### Scenario: Question waiting
- **WHEN** a session is Needs you
- **THEN** the control is disabled with "Answer the question first."

#### Scenario: Handed over
- **WHEN** a session is Handed over and the user asks for Write handover again
- **THEN** the action is available

### Requirement: Handed over holds until the handover is replaced or resolved
A session SHALL be Handed over when a handover was written for it, it is not Working, Working in background or Needs you, and the handover is still open. A handover SHALL stay open when the session is resumed and its turn ends, and SHALL stop being open only when a newer handover is written for the session or the issue tracking the handover is resolved. A session that is no longer running SHALL be Handed over, not Ended, while its handover is open. While a resumed session's turn runs it SHALL show its running status. One rule SHALL decide this for every surface.

#### Scenario: Process gone
- **WHEN** a session with an open handover has no running process
- **THEN** its status is Handed over

#### Scenario: Resumed in the same session
- **WHEN** a handed-over session gets a new prompt
- **THEN** it is Working while the turn runs and Handed over when the turn ends

#### Scenario: Handover replaced or resolved
- **WHEN** a newer handover is written, or the handover's issue is marked resolved
- **THEN** the older handover no longer makes the session Handed over, and it shows Your turn or Ended

### Requirement: Needs you wording names the decision
A session that is Needs you SHALL be labelled "Needs decision: <tool>" when it waits on a permission prompt for a named tool, "Needs decision" when no tool is named, and "Asking a question" when it waits on a question. Any other waiting text SHALL be shown as is.

#### Scenario: Permission prompt
- **WHEN** the registry says `waiting` with `waitingFor` "permission prompt" and the prompt names the Bash tool
- **THEN** the label is "Needs decision: Bash"

#### Scenario: Question
- **WHEN** the registry says `waiting` with `waitingFor` "input needed"
- **THEN** the label is "Asking a question"

### Requirement: Surfaces share one status set
The widget, the Live list, the All sessions list, the Timeline and the Issues view SHALL read the API's typed status and SHALL NOT interpret raw registry words. Each status SHALL have one word and one icon across surfaces, with colour never the only cue.

#### Scenario: Live list
- **WHEN** the Live list shows a session whose raw status is `waiting` for a question
- **THEN** it shows "Asking a question", not the raw word

#### Scenario: Timeline
- **WHEN** a session is Working in background
- **THEN** its Timeline badge shows the same word and icon as the Live list
