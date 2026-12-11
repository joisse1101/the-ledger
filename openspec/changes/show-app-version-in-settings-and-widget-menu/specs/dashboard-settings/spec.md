## ADDED Requirements

### Requirement: Settings shows an "About this copy" card first
The Settings page SHALL show an "About this copy" card as its first card. It SHALL hold a one-sentence summary and a read-only list of Version and Commit, read from the instance data the page already loads, with no buttons or inputs. At phone width the labels SHALL stack above their values. State SHALL be conveyed in words, never by colour alone.

#### Scenario: Installed copy
- **WHEN** the backend reports the stable role with a version and a commit
- **THEN** the card says "You are using the installed release.", Version shows the version with a leading "v" (for example `v1.0.0`; a pull-request build such as `pr-98-425056d` is shown as it is) and Commit shows the first 7 characters of the commit

#### Scenario: Source checkout
- **WHEN** the backend reports the dev role
- **THEN** the card says "You are using a source checkout, not the installed release. It has no version of its own.", Version shows "Not versioned" and Commit shows "None recorded"

#### Scenario: Installed copy with an unreadable release file
- **WHEN** the backend reports the stable role with no version and no commit
- **THEN** the card says "You are using the installed release, but its release file could not be read.", Version shows "Unknown" with a note that the release file is unreadable, and Commit shows "Unknown"

#### Scenario: The card is read only
- **WHEN** the Settings page is shown
- **THEN** the About card has no button, input or link

#### Scenario: Phone width
- **WHEN** the Settings page is shown at phone width
- **THEN** each label of the About card sits above its value

#### Scenario: Instance data not available
- **WHEN** the instance data is still loading or could not be read
- **THEN** the card is not shown with a guessed state: it shows no Version or Commit values until the data arrives
