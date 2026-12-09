# Spec Delta

## ADDED Requirements

### Requirement: The runtime requirements cover every package the app imports to run
The requirements file that a release install uses SHALL list every third-party package the backend and the terminal session host import at startup. An installed copy SHALL NOT depend on a package that only the development requirements list.

#### Scenario: Installed copy starts a terminal
- **WHEN** the release zip is installed from its requirements file alone and a terminal is started from the portal
- **THEN** the session host starts and the terminal opens, with no missing-module error

#### Scenario: Host imports an unlisted package
- **WHEN** a module the session host imports at startup uses a third-party package that the runtime requirements do not list
- **THEN** the test suite fails and names the package
