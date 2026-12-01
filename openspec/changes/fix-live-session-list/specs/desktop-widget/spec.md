## ADDED Requirements

### Requirement: The widget lists the same sessions as the Live list
The widget's session list SHALL contain exactly the sessions the Live sessions list shows: running sessions only, one row per session ID, with no spare workers. A session that ends SHALL leave the widget within a few seconds, including a background session.

#### Scenario: Session ends
- **WHEN** a session's process stops, whether or not its registry file is removed
- **THEN** its widget row is gone within a few seconds

#### Scenario: Duplicate session ID
- **WHEN** two running processes report the same session ID
- **THEN** the widget shows one row for it

#### Scenario: Spare worker
- **WHEN** the registry holds a spare worker
- **THEN** the widget shows no row for it

### Requirement: Rows mark background sessions with a pill
A widget row for a background session SHALL show a small "bg" pill after the project name and branch. The pill SHALL be legible on a plain row and on a row tinted for a waiting prompt, an idle session or an error, and SHALL stay readable at any transparency setting. A session of any other kind SHALL show no pill. The pill SHALL carry the hover text "Background session, no window", and clicking the row SHALL behave as before.

#### Scenario: Background session
- **WHEN** a live session's kind is background
- **THEN** its row shows a "bg" pill after the name

#### Scenario: Tinted row
- **WHEN** a background session's row is tinted green because the session is idle
- **THEN** the pill is still readable against the tint

#### Scenario: Interactive session
- **WHEN** a live session's kind is interactive
- **THEN** its row shows no pill and its name stays aligned with the other rows
