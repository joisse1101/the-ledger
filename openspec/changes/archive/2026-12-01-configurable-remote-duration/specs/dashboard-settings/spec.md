## ADDED Requirements

### Requirement: Settings page sets how long Remote mode stays on
The Settings page SHALL have a "Remote mode" section with the number of hours Remote mode stays on after it becomes ready. The number SHALL be a whole number from 1 to 24, and 8 when never set. A value outside that range, or not a whole number, SHALL be rejected with a message saying why and SHALL leave the stored number unchanged.

#### Scenario: Never set
- **WHEN** the user opens the Settings page and has never saved a Remote mode duration
- **THEN** the section shows 8, and Remote mode turns itself off 8 hours after it becomes ready

#### Scenario: Saved
- **WHEN** the user enters 2 and saves
- **THEN** the section shows 2 after a reload, and the next time Remote mode becomes ready it turns itself off 2 hours later

#### Scenario: Out of range or not a whole number
- **WHEN** the user saves 0, 25, 1.5 or text
- **THEN** the page shows the reason next to the field and the stored number is unchanged

### Requirement: The Remote mode duration applies to the next session and stays local
A saved Remote mode duration SHALL apply the next time Remote mode becomes ready, and SHALL NOT change a Remote mode session that is already on. It SHALL be stored only on the machine running the app, in the same place as the other settings, SHALL be independent of them, and reading or saving it SHALL be refused unless the request is local.

#### Scenario: Running session keeps its expiry
- **WHEN** Remote mode is on with 3 hours left and the user saves a different number
- **THEN** the running session still turns off when its original 3 hours are up, and the countdown shown does not change

#### Scenario: Survives a restart
- **WHEN** the user sets the duration to 4 and the app is restarted
- **THEN** the section shows 4 and the next Remote mode session lasts 4 hours

#### Scenario: Independent of other settings
- **WHEN** the user changes the Remote mode duration
- **THEN** the worktree folders, the widget settings and the break length are unchanged, and changing any of those leaves the duration as it was

#### Scenario: Remote request refused
- **WHEN** a device on the network reads or saves the Remote mode duration, even with a valid access token
- **THEN** it is refused and the stored number is unchanged
