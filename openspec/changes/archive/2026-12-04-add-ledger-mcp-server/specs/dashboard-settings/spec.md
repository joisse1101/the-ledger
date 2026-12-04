# Spec Delta

## ADDED Requirements

### Requirement: Settings page manages MCP keys
The Settings page SHALL have an "MCP keys" section that lists this copy's keys with each key's name, creation time and last-used time ("never" when unused). The user SHALL be able to create a key by giving a name, and to revoke any listed key after confirming. The rules for the keys themselves are defined by the mcp-server capability.

#### Scenario: Listing keys
- **GIVEN** keys named `laptop` (used today) and `desktop` (never used) exist
- **WHEN** the user opens the Settings page
- **THEN** the MCP keys section lists both, with `desktop` shown as never used

#### Scenario: Revoking asks first
- **WHEN** the user chooses to revoke `laptop`
- **THEN** the page asks for confirmation, and the key is revoked and leaves the list only after the user confirms

#### Scenario: Name required and unique
- **WHEN** the user tries to create a key with an empty name, or a name another key already has
- **THEN** no key is created and the page says why

### Requirement: A new key is shown once with how to use it
After a key is created, the Settings page SHALL show its full value once, with a copy button and a ready-to-run `claude mcp add` command for a client on another device that includes the key. It SHALL say the key will not be shown again, and that a device on the network can use it only while Remote mode is on. Once the user dismisses it, the page SHALL NOT be able to show the key again.

#### Scenario: Key shown at creation
- **WHEN** the user creates a key named `laptop`
- **THEN** the page shows the key, a copy button, a `claude mcp add` command that carries it, and a note that it will not be shown again

#### Scenario: Key gone after dismissing
- **WHEN** the user dismisses the new key and reopens the Settings page
- **THEN** `laptop` is listed without its value
