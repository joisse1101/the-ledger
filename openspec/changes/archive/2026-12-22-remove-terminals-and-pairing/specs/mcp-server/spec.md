# Spec Delta

## MODIFIED Requirements

### Requirement: The MCP tools only read
The endpoint SHALL offer only tools that read data. No tool SHALL delete, change settings, answer a prompt, switch Remote mode, open a window, or change any stored state other than a key's last-used time.

#### Scenario: No action tools are listed
- **WHEN** a client lists the endpoint's tools
- **THEN** every tool listed reads data, and none of them performs an action

## ADDED Requirements

### Requirement: An MCP key opens only the MCP endpoint
An MCP key SHALL be accepted only at `/api/mcp`. Every other address of the app SHALL treat a request that carries only an MCP key as carrying no credential.

#### Scenario: Key used on a dashboard route
- **WHEN** a device sends a valid MCP key to `GET /api/transcripts`
- **THEN** it is refused as unauthorized

## REMOVED Requirements

### Requirement: An MCP key opens nothing else
**Reason**: Renamed and reworded because terminals and device pairing are removed.
**Migration**: See the requirement "An MCP key opens only the MCP endpoint".
