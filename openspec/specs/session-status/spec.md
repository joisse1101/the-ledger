# session-status Specification

## Purpose

TBD - created by archiving change session-status-model. Update Purpose after archive.

## Requirements

### Requirement: Every session has one typed status
The API SHALL give each live session exactly one status from this set: `working`, `working-in-background`, `needs-you`, `your-turn`, `handed-over`, `ended`, `unknown`. The set SHALL be an enumeration; no other string SHALL appear as a session's status. The registry's raw word SHALL be sent separately and SHALL NOT replace the status.

#### Scenario: Registry values map to statuses
- **WHEN** the registry status is `busy`, `shell`, `idle`
- **THEN** the status is `working`, `working-in-background`, `your-turn` respectively

#### Scenario: Unknown value
- **WHEN** the registry status is a word outside the known set, such as `sleeping`
- **THEN** the status is `unknown` and the raw text `sleeping` is available for display

#### Scenario: Unreadable registry file
- **WHEN** a session's registry file is missing or unreadable
- **THEN** the session's status is `ended`

### Requirement: Needs you covers prompts and questions
A session SHALL be `needs-you` when the Ledger holds a pending prompt for it or the registry status is `waiting`. For the registry case the label SHALL be "Needs permission" when `waitingFor` is "permission prompt", "Has a question" when it is "input needed", and `waitingFor` as is for any other text.

#### Scenario: Permission prompt
- **WHEN** the registry says `waiting` with `waitingFor` "permission prompt"
- **THEN** the status is `needs-you` and the label is "Needs permission"

#### Scenario: Question
- **WHEN** the registry says `waiting` with `waitingFor` "input needed"
- **THEN** the status is `needs-you` and the label is "Has a question"

#### Scenario: Relay prompt wins
- **WHEN** the registry says `busy` and the Ledger holds a pending prompt for the session
- **THEN** the status is `needs-you`

### Requirement: Statuses have a fixed precedence
When several statuses apply, the first of this order SHALL win: `needs-you`, `working`, `working-in-background`, then `your-turn` or `handed-over`. `handed-over` SHALL only replace `your-turn` when a handover has been recorded for the session.

#### Scenario: Waiting beats working
- **WHEN** a session is `busy` and has a pending prompt
- **THEN** its status is `needs-you`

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
No surface SHALL draw a status or the Quiet warning in the error (red) colour. An `unknown` status SHALL be drawn neutral with its raw text.

#### Scenario: Background shell
- **WHEN** a session's registry status is `shell`
- **THEN** the widget, the Live list and the Terminals list show it as working in the background, neither red nor idle

### Requirement: Every surface uses the shared set
The widget, the Live list and the Terminals list SHALL read the API's typed status and SHALL NOT interpret raw registry words. Each status SHALL have one word and one icon across surfaces, with colour never the only cue.

#### Scenario: Terminals row
- **WHEN** a live session is `working-in-background`
- **THEN** the Terminals row shows it as working, not idle

#### Scenario: Live list
- **WHEN** the Live list shows a session whose raw status is `waiting`
- **THEN** it shows "Needs permission" or "Has a question", not the raw word

### Requirement: Handed over in the live list
`/api/live` SHALL give a live session the status `handed-over` when its registry state is idle and it has a handover written after its last change (the later of its registry update and its transcript's last write). A session that changed after the handover, or is not idle, SHALL have its ordinary status, and a session that is no longer live SHALL be Ended even when it has a handover. The Timeline and the transcripts list SHALL use the same rule.

#### Scenario: Handed over, then used again
- **WHEN** a handed-over session gets a new prompt
- **THEN** it is Working, and Your turn (not Handed over) when the turn ends, until a new handover is written

#### Scenario: Process gone
- **WHEN** a handed-over session's process exits
- **THEN** it is Ended and its handover stays readable
