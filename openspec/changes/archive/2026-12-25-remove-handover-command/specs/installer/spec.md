# Spec Delta

## REMOVED Requirements

### Requirement: The /handover command is one of the extras
**Reason**: The command moved to the toolkit, so the Ledger has no skill file to install.
**Migration**: Install the toolkit for `/jois-session-handover`. Remove the command's switch from unattended installs. A copy that the Ledger installed stays until its `handover` skill folder is deleted by hand.
