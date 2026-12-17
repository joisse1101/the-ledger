## ADDED Requirements

### Requirement: The Timeline view lists session cards in bands
The Timeline view SHALL list the sessions that `GET /api/timeline` returns for the shared filters as cards, newest activity first. Cards of sessions that are not Completed or Handed over SHALL be in a Now band. Completed and Handed over cards updated since the user last looked SHALL be in a Since you left band, under a marker that names that time. All other cards SHALL be in a band per day. A summary strip SHALL show the number of sessions per status, unaffected by the Status filter.

#### Scenario: Bands
- **WHEN** one session is working, one finished after the user's last visit and one finished the day before
- **THEN** the cards are in Now, Since you left and Yesterday

#### Scenario: Nothing since you left
- **WHEN** a last visit is remembered and no card is newer
- **THEN** the Since you left band says nothing new happened since that time

### Requirement: A Timeline card shows what a session is doing and why
Each card SHALL show the title, the status with its Quiet warning, project and branch, why it started (the first prompt), the latest checkpoint or a promise of the first one, a link to the session detail card, and a Show checkpoints control that lists the checkpoint history oldest first. A handed-over card SHALL show a link that opens the handover text. A failed checkpoint SHALL be shown as a notice on the card.

#### Scenario: Show checkpoints
- **WHEN** the user presses Show checkpoints on a card with checkpoints
- **THEN** the history shows with the start first and the latest checkpoint marked, and the control reads Hide checkpoints

#### Scenario: No summary yet
- **WHEN** a working session has no checkpoint
- **THEN** the card says there is nothing to report yet and when the first summary is due

#### Scenario: Open the session card
- **WHEN** the user presses Open session card
- **THEN** the session detail dialog opens for that session

### Requirement: The Timeline explains an empty list
When no session exists the Timeline SHALL explain that it fills as sessions run. When the filters match nothing it SHALL name the filters that are on and offer Clear filters.

#### Scenario: No results
- **WHEN** the filters are Completed and Flagged only and nothing matches
- **THEN** a message names both and Clear filters resets them
