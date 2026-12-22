## REMOVED Requirements

### Requirement: Checkpoint interval setting
**Reason**: Checkpoints are no longer written on a timer.
**Migration**: None; old values in the settings file are ignored.

### Requirement: Handover minutes setting
**Reason**: Handovers are no longer written on a timer.
**Migration**: None; old values in the settings file are ignored.

## ADDED Requirements

### Requirement: Settings shows a Claude calls card
Settings SHALL show a "Claude calls" card that says the Ledger calls Claude only when the user asks, that each run shows an estimate first and counts against the user's Claude plan, and that the card is information only. It SHALL have no input, toggle or Save button, and `GET /api/settings` SHALL no longer return `checkpoints` or `handover`. A request that sets them SHALL be ignored.

#### Scenario: Card only
- **WHEN** the user opens Settings
- **THEN** the Claude calls card is shown with no control, and no checkpoint or handover timer control exists

#### Scenario: Phone width
- **WHEN** the page is 390 px wide
- **THEN** the same card is shown with the same text
