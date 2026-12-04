# Spec Delta

## MODIFIED Requirements

### Requirement: Only the PC revokes other devices
Only the machine running the app SHALL be able to revoke any paired device. A paired device SHALL be able to revoke itself. Revoking SHALL close that device's terminal connections at once and refuse its later proofs. Revoking SHALL also switch off auto-approve on every session where that device switched it on. The portal sessions themselves SHALL keep running.

#### Scenario: Revoke a lost phone
- **WHEN** the user revokes a phone on the PC while the phone has a terminal open
- **THEN** the phone's terminal closes at once, its later requests are refused, and the session keeps running

#### Scenario: Device forgets itself
- **WHEN** a paired device chooses to remove itself
- **THEN** it is unpaired and must pair again to use terminals

#### Scenario: Remote revoke of another device refused
- **WHEN** a paired device tries to revoke a different device
- **THEN** it is refused

#### Scenario: Revoking ends the device's auto-approve
- **WHEN** a phone switched auto-approve on for a live session and the user then revokes that phone
- **THEN** auto-approve is off for that session, the session keeps running, and auto-approve that the PC or another device switched on for other sessions is unchanged
