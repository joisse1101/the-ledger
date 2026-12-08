# Spec Delta

## MODIFIED Requirements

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
