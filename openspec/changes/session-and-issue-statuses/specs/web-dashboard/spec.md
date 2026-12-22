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
The Issues view SHALL list flagged issues under the shared Filters bar (Range and Project) and the issue status chips, with status, repo, where each was found and the sessions that carry it. Selecting one SHALL show a trace of where it was flagged and what happened since. Mark resolved SHALL close an issue. The header's Issues count SHALL count issues that are not resolved. The view SHALL NOT filter issues by the status of the session they were found in.

#### Scenario: Nothing under a chip
- **WHEN** no issue is Resumed and the Resumed chip is chosen
- **THEN** the view says no issue has that status

#### Scenario: Per-issue actions
- **WHEN** an issue is not resolved
- **THEN** its row offers Write an issue (only until it is filed) and Mark resolved

## MODIFIED Requirements

### Requirement: Manage Sessions has one collapsed Filters bar
Every view SHALL show a Filters bar that starts collapsed: a Filters button with the number of filters set, a one-line summary of them, and Clear while any is set. The panel SHALL hold Range (past day, week, month or chosen months, on Timeline and Issues only), Project and Flagged only. Status SHALL NOT be in the panel: it is the row described in "One Status filter row beside the Filters bar". Group by (Time or Project) SHALL stay visible beside the bar on the Timeline while the panel is closed. The filters SHALL be kept in the URL and shared by the views, and Clear SHALL reset them, Status included, without changing the view or Group by. Chosen months SHALL replace the range. The Issues view's panel SHALL hold only Range and Project.

#### Scenario: Summary and count
- **WHEN** the user picks Past day and Flagged only
- **THEN** the summary names them, the button shows 2, and Clear is shown; Status is not counted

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
The Timeline view SHALL list the sessions that `GET /api/timeline` returns for the shared filters as cards, newest activity first. Cards of sessions that are not Ended or Handed over SHALL be in a Now band. Ended and Handed over cards updated since the user last looked SHALL be in a Since you left band, under a marker that names that time. All other cards SHALL be in a band per day. A summary strip SHALL show the number of sessions per status (Working, Working in background, Needs you, Handed over, Ended), unaffected by the Status filter.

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
