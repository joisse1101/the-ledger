## ADDED Requirements

### Requirement: The Terminals section of Settings has an address of its own
The "Terminals" section of the Settings page SHALL be reachable through the address fragment `#terminals`, so a link from another page can open Settings with that section in view.

#### Scenario: Open by fragment
- **WHEN** the user opens the Settings page with `#terminals` in the address
- **THEN** the page scrolls to the "Terminals" section and shows "Sessions running at once"
