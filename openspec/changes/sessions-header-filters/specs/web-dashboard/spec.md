## ADDED Requirements

### Requirement: Manage Sessions has a shared header and three views
The Manage Sessions page SHALL show a header with its title and a view switch: All sessions, Timeline and Issues, the last with the number of open flagged issues. The chosen view SHALL be kept in the URL, and All sessions SHALL be the default. Timeline and Issues SHALL show their own panel under the same header and filters.

#### Scenario: Switch view
- **WHEN** the user chooses Timeline
- **THEN** the Timeline panel shows under the header and the URL names the view

#### Scenario: Open on a view
- **WHEN** the page opens with the Issues view in its URL
- **THEN** the Issues panel shows

### Requirement: Manage Sessions has one collapsed Filters bar
Every view SHALL show a Filters bar that starts collapsed: a Filters button with the number of filters set, a one-line summary of them, and Clear while any is set. The panel SHALL hold Range (past day, week, month or chosen months, on Timeline and Issues only), Project, Status (All, Ongoing, Completed, Handed over) and Flagged only. Group by (Time or Project) SHALL stay visible beside the bar on the Timeline while the panel is closed. The filters SHALL be kept in the URL and shared by the views, and Clear SHALL reset them without changing the view or Group by. Chosen months SHALL replace the range.

#### Scenario: Summary and count
- **WHEN** the user picks Past day, Completed and Flagged only
- **THEN** the summary names them, the button shows 3, and Clear is shown

#### Scenario: Clear
- **WHEN** the user presses Clear
- **THEN** every filter returns to its default and Group by is unchanged

#### Scenario: Filters follow the view
- **WHEN** the user sets Status to Ongoing and switches view
- **THEN** the other view shows the same Status

### Requirement: The All sessions list shows each session's status
Each row of the All sessions list SHALL show its typed session status as a badge, and the list SHALL apply the Project, Status and Flagged only filters through the API. A row of an ended session SHALL show no badge.

#### Scenario: Working row
- **WHEN** a listed session is working and quiet for 32 minutes
- **THEN** its row shows the Working badge and the Quiet warning

#### Scenario: Status filter
- **WHEN** the user chooses Ongoing
- **THEN** the list asks the API for status `ongoing` and shows only those rows
