# Spec Delta

## ADDED Requirements

### Requirement: The installer installs a release package as the stable copy
The installer SHALL install a release package, given as a zip or as an extracted folder, into its own
version folder under the user's local application data, outside every checkout. Running the
installer from an extracted release package with no package named SHALL install that package. It
SHALL prepare the version's backend environment and widget packages before making it current.

#### Scenario: Install from a downloaded zip
- **WHEN** the user runs the installer with a downloaded release zip and no stable copy exists
- **THEN** the release is installed into its own version folder, becomes the current version, and the stable copy starts and serves the dashboard

#### Scenario: Install from the extracted package
- **WHEN** the user extracts a release zip and runs its installer with no arguments
- **THEN** that release is installed as the stable copy

#### Scenario: Broken package
- **WHEN** the package has no release manifest or a dependency cannot be installed
- **THEN** the installer says what failed, leaves the current version in use, and exits with a failure code

### Requirement: Installing a new version replaces the running stable copy safely
When a stable copy is already installed, the installer SHALL stop the running stable copy, make the
new version current, and start it again. It SHALL keep the previously current version and remove
versions older than that. Reinstalling the version already current SHALL rebuild it in place.

#### Scenario: Upgrade
- **WHEN** version 1.4.0 is current and running and the user installs 1.5.0
- **THEN** 1.4.0 is stopped, 1.5.0 becomes current and is started, and the 1.4.0 folder is kept

#### Scenario: Old versions pruned
- **WHEN** 1.4.0 is kept as the previous version and the user installs 1.6.0 over 1.5.0
- **THEN** the 1.4.0 folder is removed and 1.5.0 is kept

### Requirement: The user can roll back to the previous version
The installer SHALL offer a rollback that stops the stable copy, makes the kept previous version
current, and starts it again. It SHALL say so and change nothing when there is no previous version.

#### Scenario: Roll back
- **WHEN** 1.5.0 is current, 1.4.0 is kept, and the user asks for a rollback
- **THEN** 1.4.0 becomes current and running, with the same data

#### Scenario: Nothing to roll back to
- **WHEN** only one version is installed and the user asks for a rollback
- **THEN** the installer says there is no previous version and changes nothing

### Requirement: The first install can import data from a checkout
On the first install, when the stable copy's data folder is empty, the installer SHALL offer to copy
the history, databases, settings and paired devices from a checkout the user names. It SHALL copy,
never move, and SHALL NOT overwrite a data folder that already holds data.

#### Scenario: Import accepted
- **WHEN** the user installs for the first time and names the main checkout as the source
- **THEN** the stable copy starts with that checkout's history, settings and paired devices, and the checkout's own files are unchanged

#### Scenario: Data already present
- **WHEN** the data folder already holds data and the installer runs again
- **THEN** no import is offered and the existing data is left as it is

### Requirement: Extras target the stable copy when one is installed
When a stable copy is installed, every extra the installer sets up SHALL target the stable copy, even
when the installer runs from a checkout. The shortcuts SHALL start the current stable version, the
backup task SHALL use the stable copy's data, and the relay hook SHALL use the stable copy's port. An
extra SHALL keep working after an upgrade or rollback without being reinstalled.

#### Scenario: Shortcut after upgrade
- **WHEN** the widget shortcut was installed with 1.4.0 and the user upgrades to 1.5.0
- **THEN** the shortcut starts 1.5.0

#### Scenario: Installer run from a checkout
- **WHEN** a stable copy is installed and the user runs the installer from a checkout and accepts the relay hook
- **THEN** the relay hook is installed for the stable copy's backend port, not a port of the checkout
