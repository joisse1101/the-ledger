# device-pairing Specification

## Purpose

Makes terminal access from another device need a device the user approved once on the PC, so a stolen access token on its own can't open a terminal, and lets the user see and revoke those devices.

## Requirements

### Requirement: A device pairs with a key that stays in its browser
A device SHALL pair by creating a key pair in its browser whose private key the page can't read or export. It SHALL send only the public key, with a name the user gives the device, as a pairing request. The request SHALL show a short code on the device for the user to compare on the PC. A pairing request SHALL need the access token and SHALL expire after ten minutes if not approved.

#### Scenario: Request pairing
- **WHEN** a signed-in phone asks to pair and the user names it
- **THEN** a pairing request is created and the phone shows a short code while it waits

#### Scenario: Request expires
- **WHEN** a pairing request is not approved within ten minutes
- **THEN** it is dropped and the device must ask again

### Requirement: Only the PC's own browser approves a pairing
Only a request from the machine running the app SHALL be able to approve or reject a pairing request. The PC SHALL show each pending request with its device name and short code. A device with a valid access token SHALL NOT be able to approve any request, its own included.

#### Scenario: Approve on the PC
- **WHEN** the user approves a pending request on the PC after matching its code
- **THEN** the device is paired and the waiting device is told it can now use terminals

#### Scenario: Remote approval refused
- **WHEN** another device sends an approval with a valid access token
- **THEN** it is refused and no device is paired

### Requirement: Terminal access from another device needs a device proof
A request from another device to list, start, open, type into or end a portal session SHALL be refused unless it carries the access token and also proves it holds a paired device's private key, by signing a fresh single-use challenge from the server. A proof SHALL be valid for at most one hour, and never past Remote mode turning off.

#### Scenario: Stolen token alone
- **WHEN** a device presents a valid access token but no device proof and asks to open a terminal
- **THEN** it is refused

#### Scenario: Replayed proof
- **WHEN** a request reuses a challenge signature that was already used
- **THEN** it is refused

#### Scenario: Paired device
- **WHEN** a paired device signs a fresh challenge and presents the access token
- **THEN** it can list, start and open portal sessions while Remote mode is ready

### Requirement: The portal lists paired devices
The app SHALL list each paired device with its name, when it was paired, when it was last seen, and which portal session it has open now, if any. It SHALL list pending pairing requests on the PC. Any paired device and the PC's own browser SHALL be able to view the list.

#### Scenario: Device shown as connected
- **WHEN** a paired phone has a terminal open
- **THEN** the device list shows that phone as connected to that session

#### Scenario: Last seen updates
- **WHEN** a paired device makes a request with a valid proof
- **THEN** its last-seen time updates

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

### Requirement: Pairings survive restarts
Paired devices SHALL be kept on the machine running the app and SHALL survive backend restarts and Remote mode turning off and on. Only public keys and device details SHALL be stored, never a private key or the access token.

#### Scenario: Restart keeps pairings
- **WHEN** the backend restarts and Remote mode is turned on again
- **THEN** a previously paired phone can open terminals again with its new sign-in, without pairing again
