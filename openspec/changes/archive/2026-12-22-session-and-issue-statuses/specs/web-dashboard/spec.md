## ADDED Requirements

### Requirement: One Status filter row beside the Filters bar
The All sessions, Timeline and Progress report views SHALL show one Status row, always visible beside the Filters bar (not inside its panel), with the options All, Ongoing, Handed over and Ended, each with the number of sessions it holds. The counts SHALL follow the other filters and ignore the Status choice. The choice SHALL be kept in the URL and shared by the three views. The Live list and the widget SHALL have no Status row.

#### Scenario: Row is always visible
- **WHEN** the Filters panel is closed
- **THEN** the Status row is still shown beside the bar

#### Scenario: Counts
- **WHEN** the project filter leaves 16 sessions, of which 9 are Working, Needs you or Your turn
- **THEN** All shows 16, Ongoing shows 9, and the counts do not change when Ended is chosen

#### Scenario: Shared between views
- **WHEN** the user chooses Handed over and switches from the Timeline to the All sessions list
- **THEN** the list shows only Handed over sessions

### Requirement: Issue status chips
The Issues view SHALL show a Status row of chips instead of the session Status row: All, Open, Handed over, Resumed, Filed as issue and Resolved, each with its count. All SHALL count every issue including resolved ones. The Resumed and Handed over chips SHALL list handover issues only. The chip choice SHALL replace the Open/All switch, and Open SHALL no longer hide issues by itself. Below the list a legend SHALL explain the five statuses. "In a session" SHALL not appear anywhere.

#### Scenario: Counts
- **WHEN** the list holds 3 open, 1 handed over, 1 resumed, 2 filed and 4 resolved issues
- **THEN** All shows 11 and each chip shows its own number

#### Scenario: Legend
- **WHEN** the user opens the Issues view
- **THEN** the legend lists Open, Handed over, Resumed, Filed as issue and Resolved with the meanings of the design

### Requirement: Issues view lists flagged issues
The Issues view SHALL list flagged issues under the shared Filters bar (Range and Project) and the issue status chips, with status, repo, where each was found and the sessions that carry it. Selecting one SHALL show a trace of where it was flagged and what happened since. Mark resolved SHALL close an issue. The header's Issues count SHALL count issues that are not resolved, and read "N not resolved" while the Issues view is open. The view SHALL open with its first issue selected, so its trace shows. A written issue SHALL offer View issue #N, and an issue's prompt button SHALL read "Copy a prompt for this issue". The view SHALL NOT filter issues by the status of the session they were found in.

#### Scenario: Nothing under a chip
- **WHEN** no issue is Resumed and the Resumed chip is chosen
- **THEN** the view says so in words of that chip (for Open: "No open issues. Everything found so far is resolved. Switch to All to see them.")

#### Scenario: Per-issue actions
- **WHEN** an issue is not resolved
- **THEN** its row offers Write an issue (only until it is filed) and Mark resolved

### Requirement: List rows say what they mean for resuming
In the All sessions list, the Status cell of a row SHALL say what the status means for resuming: a Working or Working in background row SHALL read "In your terminal" and "No resume command while this session is working." and offer no Copy resume command; a row whose folder is gone SHALL read "Folder no longer exists"; a copied command SHALL read "Resume command copied. Paste it in a terminal." The text SHALL be visible, not only spoken. A Handed over row SHALL offer Copy resume prompt and a Read handover link that opens the session card with the handover showing. The list footer SHALL say "Showing N of M. Child sessions are listed under the session that started them." and, when a cost is estimated, that subagent costs are always estimates and already inside their session's cost.

#### Scenario: Working row
- **WHEN** a listed session is working
- **THEN** its Status cell reads "In your terminal" and "No resume command while this session is working.", and its Actions cell has no Copy resume command

#### Scenario: Copied
- **WHEN** the user presses Copy resume command on an Ended row
- **THEN** the row's Status cell reads "Resume command copied. Paste it in a terminal."

#### Scenario: Handed over row
- **WHEN** a listed session is handed over
- **THEN** its row offers Copy resume command, Copy resume prompt and Read handover

### Requirement: The session card header shows status and flags
The session card SHALL show the session's status badge (with Quiet when it applies) and a tag "N flagged" in its header, for every session with a readable status. Its resume area SHALL show, in order, Copy resume command with the two lines it copies and the caption "Two lines go on the clipboard: cd first, then claude --resume.", then Copy resume prompt and Read handover side by side where a handover exists; while the session is working it SHALL say "No resume command while this session is working. It shows once the turn ends." Its handover issue line SHALL read "Handover issue: <title> · <status>" and, once the issue was taken up, "Resumed in <session>. Trace: handover written <day time>, resumed <time>." The delete control SHALL read "Delete session" with the caption "Deleting also removes its subagent transcripts. Child sessions it started are kept and listed on their own."

#### Scenario: Handed over card
- **WHEN** the card of a handed over session with 3 flags opens
- **THEN** the header shows the Handed over badge and "3 flagged", and the resume area offers the command, the prompt and Read handover

#### Scenario: Working card
- **WHEN** the card of a working session opens
- **THEN** it offers no resume command and says it shows once the turn ends

### Requirement: The progress report marks handed over sessions
The progress report SHALL say under its heading "Finished means Ended or Handed over. Sessions still running are listed separately." A finished line of a Handed over session SHALL show a Handed over badge and, when it has a resume issue, "Open resume issue: <title>", which opens that issue in the Issues view. Copy as text SHALL read "Copied" after it copies, and say "Copied N lines as Markdown. Preview:". With nothing finished the report SHALL say "No finished tasks in the past day" (or week, month, chosen months) and Copy as text SHALL be off with "Nothing to copy: no ended sessions in this range."

#### Scenario: Handed over line
- **WHEN** a finished session is handed over and has a resume issue
- **THEN** its line shows the badge and "Open resume issue: <title>"

### Requirement: The Timeline card words its status, result and handover
A Timeline card SHALL show "Result" (the session's own summary) for an Ended or Handed over session and "Now" otherwise, a meta line "Started <time> · working <duration>" (Working, Working in background) or "Started <time> · ran <duration>" (Ended, Handed over), a "Summary failed" chip beside the status badge while its summary could not be written, and "Resumes issue: <title>" on a session that carries a handover issue. A handed over card SHALL say "Handover written <day date time> · <file>", put Read handover next to Copy resume prompt, and show its Issue line with the issue's status ("Issue: <title> · <status>"). A working card SHALL say "No resume command while this session is working." The Months picker SHALL show one year at a time with Previous and Next year (Next off in the latest year), keep Done off until a month is ticked and say why ("Tick at least one month, then press Done. You can tick several, for example Nov and Dec."). An empty Timeline for the chosen filters SHALL name them ("No ended sessions are flagged" when Status and Flagged only are both on).

#### Scenario: Summary failed
- **WHEN** the last summary of a Your turn session failed
- **THEN** its card shows a "Summary failed" chip beside the Your turn badge, and the alert with Retry below

#### Scenario: Months picker
- **WHEN** the user opens Choose months and ticks nothing
- **THEN** Done is off and the line "Tick at least one month, then press Done." is shown

## MODIFIED Requirements

### Requirement: Manage Sessions has one collapsed Filters bar
Every view SHALL show a Filters bar that starts collapsed: a Filters button with the number of filters set, a one-line summary of them, and Clear while any is set. The panel SHALL hold Range (past day, week, month or chosen months, on Timeline and Issues only), Project and Flagged only. Status SHALL NOT be in the panel: it is the row described in "One Status filter row beside the Filters bar". Group by (Time or Project) SHALL stay visible beside the bar on the Timeline while the panel is closed. The filters SHALL be kept in the URL and shared by the views, and Clear SHALL reset them, Status included, without changing the view or Group by. Chosen months SHALL replace the range. The Issues view's panel SHALL hold only Range and Project. A chosen Status SHALL count as a filter in the badge, SHALL be named in the summary ("All statuses" when none is chosen) and SHALL make Clear appear, on every view that has the Status row; the Issues view, which has its own chips, SHALL leave it out.

#### Scenario: Summary and count
- **WHEN** the user picks Past day and Flagged only
- **THEN** the summary names them ("Past day · All projects · All statuses · Flagged only"), the button shows 2, and Clear is shown

#### Scenario: Status counts as a filter
- **WHEN** the user chooses Ended and Flagged only on the Timeline
- **THEN** the summary reads "Past week · All projects · Ended · Flagged only", the button shows 2, and Clear is shown even when only Status is set

#### Scenario: Clear
- **WHEN** the user presses Clear
- **THEN** every filter returns to its default and Group by is unchanged

#### Scenario: Filters follow the view
- **WHEN** the user sets Status to Ongoing and switches view
- **THEN** the other view shows the same Status

### Requirement: The All sessions list shows each session's status
Each row of the All sessions list SHALL show its typed session status as a badge, and the list SHALL apply the Project, Status and Flagged only filters through the API. An ended session's row SHALL show the Ended badge; only a row with no readable status SHALL show no badge.

#### Scenario: Working row
- **WHEN** a listed session is working and quiet for 32 minutes
- **THEN** its row shows the Working badge and the Quiet warning

#### Scenario: Ended row
- **WHEN** a listed session has ended
- **THEN** its row shows the Ended badge

#### Scenario: Status filter
- **WHEN** the user chooses Ongoing
- **THEN** the list asks the API for status `ongoing` and shows only those rows

#### Scenario: Ended filter
- **WHEN** the user chooses Ended
- **THEN** the list asks the API for status `ended`

### Requirement: The Timeline view lists session cards in bands
The Timeline view SHALL list the sessions that `GET /api/timeline` returns for the shared filters as cards, newest activity first. Cards of sessions that are not Ended or Handed over SHALL be in a Now band. Ended and Handed over cards updated since the user last looked SHALL be in a Since you left band, under a marker that names that time. All other cards SHALL be in a band per day. A summary strip SHALL show six tiles with the number of sessions per status, in this order: Working, Working in background, Needs you, Your turn, Ended, Handed over, unaffected by the Status filter. Working and Working in background SHALL say "right now", Needs you and Your turn SHALL say since when the oldest such session has waited, and Ended and Handed over SHALL say "in this range". Each band SHALL carry a short line (Now: "working right now"; Since you left: "changed while you were away"; an earlier day: "seen before").

#### Scenario: Bands
- **WHEN** one session is working, one ended after the user's last visit and one ended the day before
- **THEN** the cards are in Now, Since you left and Yesterday

#### Scenario: Nothing since you left
- **WHEN** a last visit is remembered and no card is newer
- **THEN** the Since you left band says nothing new happened since that time

## REMOVED Requirements

### Requirement: Issues view
**Reason**: Reworded as "Issues view lists flagged issues": the Open/All switch and the session-status filter are replaced by the issue status chips, and Start a session is gone.
**Migration**: See "Issues view lists flagged issues" and "Issue status chips".
