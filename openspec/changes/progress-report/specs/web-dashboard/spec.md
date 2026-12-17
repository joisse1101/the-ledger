## ADDED Requirements

### Requirement: Group by Project shows the progress report
With Group by set to Project, the Timeline view SHALL show the progress report for the shared filters: a heading with the range, a section per project listing completed tasks (time, title linking to the session card, why, outcome) and a Still going list. Copy as text SHALL copy the Markdown that `GET /api/progress-report` returns and show a preview of it.

#### Scenario: Copy as text
- **WHEN** the user presses Copy as text
- **THEN** the clipboard holds the API's Markdown unchanged and a preview of it shows

#### Scenario: No completed tasks
- **WHEN** the range holds no completed task
- **THEN** each project says so, offers the next wider range, and Copy as text is disabled with the reason

### Requirement: An Ended card shows its outcome
The Result row of an Ended Timeline card SHALL show the session branch's pull request and its state when one is found.

#### Scenario: Merged pull request
- **WHEN** the branch has a merged pull request
- **THEN** the Result row names it
