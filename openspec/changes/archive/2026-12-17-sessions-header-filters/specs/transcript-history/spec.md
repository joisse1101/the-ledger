## ADDED Requirements

### Requirement: The sessions list takes the Timeline's filters and reports status
`GET /api/transcripts` SHALL accept the Timeline's `range`, `months`, `status` and `flagged_only` filters with the same meaning, and SHALL return `status`, `status_label` and `quiet_minutes` for each row. Without them, the list SHALL be unchanged. An unknown range, month or status SHALL be refused as invalid.

#### Scenario: Status on a row
- **WHEN** a listed session is not live
- **THEN** its row has status `ended`

#### Scenario: Filters
- **WHEN** the list is asked for status `ongoing` and `flagged_only`
- **THEN** it holds only running sessions that have an open flagged issue

#### Scenario: Bad value
- **WHEN** the list is asked for range `year`
- **THEN** the request is refused as invalid
