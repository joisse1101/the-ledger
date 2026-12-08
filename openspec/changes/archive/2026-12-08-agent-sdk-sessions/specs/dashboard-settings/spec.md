# Spec Delta

## ADDED Requirements

### Requirement: Settings page sets how many portal sessions run at once
The Settings page SHALL have a "Terminals" section with the number of portal sessions that may run at once, labelled "Sessions running at once". The number SHALL be a whole number from 1 to 10, and 4 when never set. A value outside that range, or not a whole number, SHALL be rejected with a message saying why and SHALL leave the stored number unchanged.

#### Scenario: Never set
- **WHEN** the user opens the Settings page and has never saved the number
- **THEN** the section shows 4

#### Scenario: Saved
- **WHEN** the user enters 6 and saves
- **THEN** the section shows 6 after a reload, and a sixth portal session can start

#### Scenario: Out of range or not a whole number
- **WHEN** the user saves 0, 11, 2.5 or text
- **THEN** the page shows the reason next to the field and the stored number is unchanged

### Requirement: The session limit applies to new starts and stays local
A saved session limit SHALL apply to the next start, continue or resume, and SHALL NOT end portal sessions already running. It SHALL be stored only on the machine running the app, in the same place as the other settings, SHALL be independent of them, and reading or saving it SHALL be refused unless the request is local.

#### Scenario: Running sessions keep running
- **WHEN** five portal sessions run and the user saves 2
- **THEN** all five keep running and the next start is refused

#### Scenario: Survives a restart
- **WHEN** the user sets the limit to 6 and the app is restarted
- **THEN** the section shows 6 and six portal sessions may run

#### Scenario: Independent of other settings
- **WHEN** the user changes the session limit
- **THEN** the worktree folders, the widget settings, the break length and the Remote mode duration are unchanged, and changing any of those leaves the limit as it was

#### Scenario: Remote request refused
- **WHEN** a device on the network reads or saves the session limit, even with a valid access token
- **THEN** it is refused and the stored number is unchanged
