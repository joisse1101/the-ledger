# Spec Delta

## MODIFIED Requirements

### Requirement: The first install can import data from a checkout
On the first install, when the stable copy's data folder is empty, the installer SHALL offer to copy
the history, databases, settings and dropped files from a checkout the user names. It SHALL copy,
never move, and SHALL NOT overwrite a data folder that already holds data.

#### Scenario: Import accepted
- **WHEN** the user installs for the first time and names the main checkout as the source
- **THEN** the stable copy starts with that checkout's history, settings and dropped files, and the checkout's own files are unchanged

#### Scenario: Data already present
- **WHEN** the data folder already holds data and the installer runs again
- **THEN** no import is offered and the existing data is left as it is
