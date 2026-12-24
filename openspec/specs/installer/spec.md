# installer Specification

## Purpose

Gives the user one place to set up the optional extras on a machine, explaining each before it changes anything, so nothing is installed without the user knowing what it does.

## Requirements

### Requirement: One installer offers each optional extra
The app SHALL provide one installer that offers every optional extra on one checklist: the desktop widget shortcut, starting the widget at sign-in, the toast hooks, the chime hooks, the relay hook, the lineage hook, and the daily history backup task. The checklist SHALL show each extra's name and whether it is installed. For the highlighted extra it SHALL say what the extra does, what it changes on the machine, and what leaving it out means. The installer SHALL change only what the user's choices change.

#### Scenario: Accepting some extras
- **WHEN** the user ticks the shortcut and the backup task and leaves the hooks unticked on a machine with nothing installed
- **THEN** the shortcut and the backup task are installed and no hook is installed or changed

#### Scenario: Changes are stated up front
- **WHEN** the toast hooks are highlighted on the checklist
- **THEN** the installer says that they edit the Claude Code settings file and register a protocol handler

#### Scenario: Chime hooks are stated up front
- **WHEN** the chime hooks are highlighted on the checklist
- **THEN** the installer says that they edit the Claude Code settings file to add sound hooks and copy one script into the user's Claude Code hooks folder

#### Scenario: Chimes without toasts
- **WHEN** the user ticks the chime hooks and leaves the toast hooks unticked
- **THEN** the chime hooks are installed and no toast hook or protocol handler is installed

#### Scenario: Declining
- **WHEN** an extra that is not installed stays unticked
- **THEN** nothing for that extra is installed or changed

#### Scenario: Lineage hook is stated up front
- **WHEN** the lineage hook is highlighted on the checklist
- **THEN** the installer says that it edits the Claude Code settings file to add a session-start hook, copies one script into the user's Claude Code hooks folder, and lets the dashboard show which session started which

#### Scenario: Summary before anything changes
- **WHEN** the user has made choices and not yet applied them
- **THEN** the installer lists which extras it will install, which it will remove and how many stay as they are, and changes nothing until the user applies

### Requirement: Accepting the shortcut also prepares the widget
When the user accepts the widget shortcut, the installer SHALL make sure the widget's dependencies are installed before finishing, so the first launch from the shortcut, which shows no window while it prepares, is not slow or silently broken.

#### Scenario: Shortcut accepted on a clean machine
- **WHEN** the user accepts the shortcut and the widget's dependencies are missing
- **THEN** the installer installs them and creates the shortcut, and the shortcut then starts the widget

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
the history, databases, settings and dropped files from a checkout the user names. It SHALL copy,
never move, and SHALL NOT overwrite a data folder that already holds data.

#### Scenario: Import accepted
- **WHEN** the user installs for the first time and names the main checkout as the source
- **THEN** the stable copy starts with that checkout's history, settings and dropped files, and the checkout's own files are unchanged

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

### Requirement: Installed extras are detected and prefilled
The installer SHALL detect which extras are installed on the machine and tick those on the checklist, with the word "installed" beside them. It SHALL leave the others unticked. The relay hook SHALL also show the backend port it was installed for, and SHALL read "needs update" when that port differs from the one the app uses now.

#### Scenario: Previously installed extras are ticked
- **WHEN** the shortcut, the chime hooks and the backup task are installed and the user runs the installer
- **THEN** those three are ticked and marked installed, and the other extras are unticked

#### Scenario: Fresh machine
- **WHEN** no extra is installed and the user runs the installer
- **THEN** every extra is unticked

#### Scenario: Relay hook out of date
- **WHEN** the relay hook is installed for port 8501, the app uses 8502 and the user runs the installer
- **THEN** the relay hook is ticked and reads "needs update", showing both ports

### Requirement: A ticked installed extra is reinstalled
When the user applies the checklist with an installed extra still ticked, the installer SHALL reinstall that extra so its scripts, links and port are current, without duplicating any entry. The relay hook SHALL be reinstalled for the backend port in use now, and the installer SHALL read the port back from the Claude Code settings file and report a failure if it is not that port.

#### Scenario: Refresh without rebuilding the app
- **WHEN** the user applies the checklist with the installed shortcut still ticked
- **THEN** the shortcut is recreated and the backend and the widget are not stopped or rebuilt

#### Scenario: Relay hook port updated
- **WHEN** the relay hook is installed for port 8501, the backend now uses 8502 and the user applies with the relay hook ticked
- **THEN** the relay hook runs with port 8502 and its settings entry is updated in place

#### Scenario: Port not written
- **WHEN** the relay hook is reinstalled and the port read back from the settings file is not the port requested
- **THEN** the installer reports the relay hook as failed and exits with a failure code

### Requirement: An installed extra can be removed on its own
When the user unticks an installed extra and applies the checklist, the installer SHALL ask once, listing every extra it will remove, and SHALL remove only those extras if the user confirms. It SHALL leave every other extra and the app itself as they are. If the user declines, it SHALL remove nothing and SHALL still install the newly ticked extras.

#### Scenario: Removing one hook
- **WHEN** the chime hooks and the toast hooks are installed, the user unticks the chime hooks and confirms
- **THEN** the chime hooks are removed, and the toast hooks, the other settings entries and the app are unchanged

#### Scenario: Removal declined
- **WHEN** the user unticks an installed extra and answers no at the confirmation
- **THEN** that extra stays installed and the installer reports that nothing was removed

#### Scenario: Unticking an extra that is not installed
- **WHEN** an extra is not installed and stays unticked
- **THEN** the installer does not run its uninstall

### Requirement: A package of the installed version offers extras only
When the installer is run from a release package whose version is already current, it SHALL ask whether to change the extras only or to rebuild the app, and extras only SHALL be the default. Choosing extras only SHALL leave the running app, its environment and its packages untouched. Rebuilding SHALL behave as reinstalling the current version does.

#### Scenario: Adding a forgotten extra
- **WHEN** version 1.1.1 is current and the user runs the installer from the 1.1.1 package and keeps the default
- **THEN** the checklist is shown and the backend is not stopped and nothing is rebuilt

#### Scenario: Rebuild chosen
- **WHEN** the user chooses to rebuild
- **THEN** the current version is rebuilt in place and the checklist follows

#### Scenario: A newer package
- **WHEN** version 1.2.0 is current and the user runs the installer from the 1.1.1 package or a 1.3.0 package
- **THEN** the installer installs that package as before and does not offer extras only

### Requirement: Switches answer each extra without the checklist
Each extra SHALL have a switch that takes ask, yes, no or remove. Yes SHALL install or reinstall the extra, no SHALL leave it as it is, and remove SHALL remove it without asking. The checklist SHALL appear only when at least one extra is left at ask and a console is available. With no console, an extra left at ask SHALL be left as it is, and a plain yes-to-all SHALL answer yes to each such extra and never remove one.

#### Scenario: Unattended removal
- **WHEN** the installer runs with the relay hook switch set to remove and no console
- **THEN** the relay hook is removed and no other extra is changed

#### Scenario: Relay hook declined while out of date
- **WHEN** the relay hook is installed for a port the app no longer uses and the installer runs with the relay hook switch set to no
- **THEN** the hook is left as it is and the installer warns that dashboard answers will not reach sessions until it is reinstalled

#### Scenario: No console and no switch
- **WHEN** the installer runs with no console and an extra's switch is not given
- **THEN** that extra is neither installed nor removed

#### Scenario: Yes to all
- **WHEN** the installer runs with the yes-to-all switch and the toast hooks are installed
- **THEN** every extra that was not answered is installed or reinstalled and none is removed

### Requirement: The /handover command is one of the extras
The installer SHALL offer the `/handover` command on the same checklist and with a switch like every other extra. It SHALL say that the extra copies one file into the user's Claude Code skills folder and that the command needs the Ledger's MCP server to be connected. A file of the same name that the Ledger did not install SHALL be left as it is and reported.

#### Scenario: Install and remove
- **WHEN** the user ticks the command, applies, and later unticks it and confirms
- **THEN** the file is copied, then removed, and no other skill or setting changes

#### Scenario: The user's own /handover
- **WHEN** the user already has a skill named `handover` that is not the Ledger's
- **THEN** the installer changes nothing there and says why

#### Scenario: Reinstalled
- **WHEN** the installer runs again with the command ticked
- **THEN** the file is the current version and there is only one
