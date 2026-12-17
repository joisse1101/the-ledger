## ADDED Requirements

### Requirement: Settings page sets the Quiet threshold
The Settings page SHALL have a "Session status" section with the number of minutes of transcript silence after which a working session shows the Quiet warning. The number SHALL be a whole number from 1 to 240, and 30 when never set. A value outside that range, or not a whole number, SHALL be rejected with a message saying why and SHALL leave the stored number unchanged. Reading or saving it SHALL be refused unless the request is local.

#### Scenario: Default
- **WHEN** the number has never been set
- **THEN** the section shows 30

#### Scenario: Change the number
- **WHEN** the user saves 45
- **THEN** after a reload the section shows 45 and a session is Quiet only after 45 silent minutes

#### Scenario: Out of range rejected
- **WHEN** the user saves 0, 241 or 7.5
- **THEN** the number is not changed and the page explains it must be a whole number from 1 to 240
