# Spec Delta

## MODIFIED Requirements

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

## REMOVED Requirements

### Requirement: An installed relay hook is offered a reinstall
**Reason**: The relay hook was the only extra the installer recognised as already installed, so it alone was offered a reinstall. Every extra is now detected and can be reinstalled from the checklist, so the special case no longer exists.
**Migration**: Use the requirements "Installed extras are detected and prefilled" and "A ticked installed extra is reinstalled". The reinstall of the relay hook still updates the backend port it uses.

## ADDED Requirements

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
