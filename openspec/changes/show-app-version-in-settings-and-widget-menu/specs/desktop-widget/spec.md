## ADDED Requirements

### Requirement: The More menu ends with a read-only version line
The More menu SHALL end with a thin rule and one muted line, after the status row, that is not an action and cannot be focused or clicked as one. It SHALL show a small dot, the kind ("Installed" or "Checkout") and the version ("not versioned" for a checkout); the words carry the state, the dot only repeats it. Hovering SHALL show a tooltip: for an installed copy the version and short commit, otherwise a short sentence saying what the copy is.

#### Scenario: Installed copy
- **WHEN** the menu is opened for an installed copy whose version is `v1.0.0`
- **THEN** the last line reads "Installed" and `v1.0.0`, and hovering it shows "Installed copy, v1.0.0, commit 4491750"

#### Scenario: Checkout
- **WHEN** the menu is opened for a checkout
- **THEN** the last line reads "Checkout" and "not versioned", and hovering it shows "Source checkout, not the installed release"

#### Scenario: Not an action
- **WHEN** the user clicks the line or tabs through the menu
- **THEN** nothing happens on click and the line never takes focus

### Requirement: The version line is right without the backend and fits the menu
The line's kind ("Installed" or "Checkout") SHALL come from the widget's own configuration, so it is right even when the backend does not answer. When an installed copy's version cannot be read, the line SHALL show "unknown" as its version. The menu window SHALL be tall enough for the line, with or without the AFK item.

#### Scenario: Height with and without AFK
- **WHEN** the AFK item is shown or hidden
- **THEN** the menu window height still fits every row including the version line

#### Scenario: Backend not answering
- **WHEN** the backend does not answer and the copy is installed
- **THEN** the line shows "Installed" and "unknown"

#### Scenario: Checkout with the backend not answering
- **WHEN** the backend does not answer and the copy is a checkout
- **THEN** the line still reads "Checkout" and "not versioned"
