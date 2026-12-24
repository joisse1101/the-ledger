# Spec Delta

## MODIFIED Requirements

### Requirement: Manage Sessions has a shared header and three views
The Manage Sessions page SHALL show a header with its title and a view switch: All sessions, Timeline and Follow-ups, the last with the number of follow-ups that are Waiting. The chosen view SHALL be kept in the URL, and All sessions SHALL be the default. Timeline and Follow-ups SHALL show their own panel under the same header. An address of the older Issues view SHALL open Follow-ups, at the same item when it names one.

#### Scenario: Switch view
- **WHEN** the user chooses Timeline
- **THEN** the Timeline panel shows under the header and the URL names the view

#### Scenario: Open on a view
- **WHEN** the page opens with the Follow-ups view in its URL
- **THEN** the Follow-ups panel shows

#### Scenario: Older address
- **WHEN** the page opens with the Issues view and issue 153 in its URL
- **THEN** the trail of FU-153 shows

### Requirement: Manage Sessions has one collapsed Filters bar
All sessions and Timeline SHALL show a Filters bar that starts collapsed: a Filters button with the number of filters set, a one-line summary of them, and Clear while any is set. The panel SHALL hold Range (past day, week, month or chosen months, on the Timeline only), Project and Flagged only. Status SHALL NOT be in the panel: it is the row described in "One Status filter row beside the Filters bar". Group by (Time or Project) SHALL stay visible beside the bar on the Timeline while the panel is closed. The filters SHALL be kept in the URL and shared by the two views, and Clear SHALL reset them, Status included, without changing the view or Group by. Chosen months SHALL replace the range. A chosen Status SHALL count as a filter in the badge, SHALL be named in the summary ("All statuses" when none is chosen) and SHALL make Clear appear. The Follow-ups view, which has its own rows, SHALL show no Filters bar.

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
- **WHEN** the user sets Status to Ongoing and switches between All sessions and Timeline
- **THEN** the other view shows the same Status

## REMOVED Requirements

### Requirement: Issue status chips
**Reason**: The Issues view is replaced by Follow-ups.
**Migration**: See "The list filters by status and kind" in follow-ups-view.

### Requirement: Issues view lists flagged issues
**Reason**: The Issues view is replaced by Follow-ups.
**Migration**: See follow-ups-view.

### Requirement: Evidence in the Issues view
**Reason**: A follow-up comes from one flag, named on its row and trail.
**Migration**: An older follow-up with several flags lists them on its trail.

### Requirement: A handover issue shows its states
**Reason**: The trail shows the steps of every kind.
**Migration**: See "The trail shows where a follow-up went" in follow-ups-view.

### Requirement: Handover evidence reads the handover
**Reason**: The trail offers the note.
**Migration**: See "The trail shows the handover note" in follow-ups-view.

### Requirement: The For tools panel
**Reason**: The design has no such panel; tools use the MCP tool.
**Migration**: Call `get_follow_up_trace`.
