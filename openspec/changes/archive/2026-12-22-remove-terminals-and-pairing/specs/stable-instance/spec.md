# Spec Delta

## MODIFIED Requirements

### Requirement: The stable copy keeps its data outside its code folder
The stable copy SHALL keep its databases, history store, settings and dropped files in one data folder outside any version folder, so installing, upgrading or
rolling back a version SHALL NOT change or lose that data.

#### Scenario: Upgrade keeps history
- **WHEN** the user installs a newer version over a stable copy that has session history
- **THEN** the new version shows the same history and settings

### Requirement: One setting moves all of the backend's state
The backend SHALL accept one setting that names the data folder and SHALL then read and write all of
its state files under it. When the setting is absent, every state file SHALL stay where it is today,
under the backend's own folder. A more specific existing setting for one file SHALL still win.

#### Scenario: Setting given
- **WHEN** the backend starts with the data folder setting pointing at an empty folder
- **THEN** its databases, settings and dropped files are all created inside that folder and nothing is written under the backend's own folder

#### Scenario: Setting absent
- **WHEN** the backend starts without the setting
- **THEN** it uses the same state files as before this change
