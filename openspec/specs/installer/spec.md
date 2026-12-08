# installer Specification

## Purpose

Gives the user one place to set up the optional extras on a machine, explaining each before it changes anything, so nothing is installed without the user knowing what it does.

## Requirements

### Requirement: One installer offers each optional extra
The app SHALL provide one installer that offers, one at a time, the desktop widget shortcut (with the choice of also starting it at sign-in), the toast hooks, the chime hooks, the relay hook, the lineage hook, and the daily history backup task. Before each question it SHALL say what the extra does, what it changes on the machine, and what declining means, and it SHALL install only what the user accepts.

#### Scenario: Accepting some extras
- **WHEN** the user accepts the shortcut and the backup task and declines the hooks
- **THEN** the shortcut and the backup task are installed and no hook is installed or changed

#### Scenario: Changes are stated up front
- **WHEN** the installer is about to offer the toast hooks
- **THEN** it first says that it edits the Claude Code settings file and registers a protocol handler

#### Scenario: Chime hooks are stated up front
- **WHEN** the installer is about to offer the chime hooks
- **THEN** it first says that it edits the Claude Code settings file to add sound hooks and copies one script into the user's Claude Code hooks folder

#### Scenario: Chimes without toasts
- **WHEN** the user accepts the chime hooks and declines the toast hooks
- **THEN** the chime hooks are installed and no toast hook or protocol handler is installed

#### Scenario: Declining
- **WHEN** the user declines an extra
- **THEN** nothing for that extra is installed or changed, and the installer moves on to the next

#### Scenario: Lineage hook is stated up front
- **WHEN** the installer is about to offer the lineage hook
- **THEN** it first says that it edits the Claude Code settings file to add a session-start hook, copies one script into the user's Claude Code hooks folder, and lets the dashboard show which session started which

### Requirement: Accepting the shortcut also prepares the widget
When the user accepts the widget shortcut, the installer SHALL make sure the widget's dependencies are installed before finishing, so the first launch from the shortcut, which shows no window while it prepares, is not slow or silently broken.

#### Scenario: Shortcut accepted on a clean machine
- **WHEN** the user accepts the shortcut and the widget's dependencies are missing
- **THEN** the installer installs them and creates the shortcut, and the shortcut then starts the widget

### Requirement: An installed relay hook is offered a reinstall
When the relay hook is already installed, the installer SHALL offer to reinstall it, and say that this updates the backend port it uses. When it is not installed, the installer SHALL ask whether to install it.

#### Scenario: Already installed
- **WHEN** the relay hook is installed and the user runs the installer
- **THEN** it offers to reinstall the hook instead of offering a first install

### Requirement: Re-running changes only what is missing or out of date
Running the installer again on a working setup SHALL change nothing that is already current. Each extra's install SHALL be safe to repeat.

#### Scenario: Second run
- **WHEN** the user runs the installer again and accepts everything
- **THEN** no shortcut, hook entry or scheduled task is duplicated, and current ones are left as they are

### Requirement: The backup task has one install route
The daily history backup task SHALL be installed through the installer, and the start command SHALL NOT install it. The existing task SHALL keep working, and the stop command's option to remove it SHALL remain.

#### Scenario: Start command no longer installs the task
- **WHEN** the user runs the start command
- **THEN** no scheduled task is created or changed

### Requirement: Individual install scripts keep working without prompts
Each existing install and uninstall script that the installer uses SHALL keep working on its own and SHALL be callable without asking the user anything, so the installer's questions are the only ones the user sees.

#### Scenario: Script run on its own
- **WHEN** a user runs one of the install scripts directly
- **THEN** it behaves as before and asks no extra questions

#### Scenario: Script called by the installer
- **WHEN** the installer runs an install script for an accepted extra
- **THEN** that script asks the user nothing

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
backup task SHALL use the stable copy's data, the relay hook SHALL use the stable copy's port, and the lineage hook SHALL record links where the stable copy reads them. An
extra SHALL keep working after an upgrade or rollback without being reinstalled.

#### Scenario: Shortcut after upgrade
- **WHEN** the widget shortcut was installed with 1.4.0 and the user upgrades to 1.5.0
- **THEN** the shortcut starts 1.5.0

#### Scenario: Installer run from a checkout
- **WHEN** a stable copy is installed and the user runs the installer from a checkout and accepts the relay hook
- **THEN** the relay hook is installed for the stable copy's backend port, not a port of the checkout

#### Scenario: Lineage hook with a stable copy
- **WHEN** a stable copy is installed and the user accepts the lineage hook from a checkout
- **THEN** the links the hook records are read by the stable copy
