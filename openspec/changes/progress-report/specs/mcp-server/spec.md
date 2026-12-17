## ADDED Requirements

### Requirement: get_progress_report returns the progress report
The server SHALL offer a read-only tool `get_progress_report` taking `time_range` (`day`, `week` or `month`) or `months` (`YYYY-MM`), optional `projects` and `include_ongoing`. It SHALL return the same Markdown as the dashboard's Copy as text for the same range and projects, plus the structured list.

#### Scenario: Same text as the dashboard
- **WHEN** the tool and `GET /api/progress-report` are called with the same range and projects
- **THEN** their `markdown` values are equal

#### Scenario: Bad range
- **WHEN** the range is not one of the allowed values
- **THEN** the tool reports an error
