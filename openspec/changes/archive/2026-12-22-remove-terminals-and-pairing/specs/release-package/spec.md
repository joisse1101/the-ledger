# Spec Delta

## ADDED Requirements

### Requirement: The runtime requirements cover every package the backend imports to run
The requirements file that a release install uses SHALL list every third-party package the backend imports at startup. An installed copy SHALL NOT depend on a package that only the development requirements list.

#### Scenario: Installed copy starts
- **WHEN** the release zip is installed from its requirements file alone and the backend is started
- **THEN** the backend starts with no missing-module error

#### Scenario: Backend imports an unlisted package
- **WHEN** a module the backend imports at startup uses a third-party package that the runtime requirements do not list
- **THEN** the test suite fails and names the package

## REMOVED Requirements

### Requirement: The runtime requirements cover every package the app imports to run
**Reason**: Renamed and reworded because terminals and device pairing are removed.
**Migration**: See the requirement "The runtime requirements cover every package the backend imports to run".
