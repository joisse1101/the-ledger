# Spec Delta

## ADDED Requirements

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
