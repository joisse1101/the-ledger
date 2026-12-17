## ADDED Requirements

### Requirement: Failed handover and Resume from handover on the Timeline
A Timeline card whose handover could not be written SHALL show a "Handover failed" chip beside Your turn, the reason and a Retry button, and SHALL keep its status. A card with a handover SHALL show Resume from handover next to Read handover on the PC; a remote device SHALL NOT see it. Pressing it SHALL start the fresh session and open it in Terminals.

#### Scenario: Retry
- **WHEN** the user presses Retry
- **THEN** the handover is requested again and the card updates

#### Scenario: Remote device
- **WHEN** the page is open on another device
- **THEN** Retry and Resume from handover are not shown
