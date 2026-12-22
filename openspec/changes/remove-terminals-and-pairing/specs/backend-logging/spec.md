# Spec Delta

## MODIFIED Requirements

### Requirement: Every request ends with one access line
The backend SHALL log one line per HTTP request when it ends, with event `http.request` and attributes for the method, the route template (for example `/api/files/{name}`, or `unmatched` when no route matched), the status, the duration in milliseconds, and whether the caller was local. A WebSocket connection SHALL log one line when it ends, with the route template, the close code and the duration.

#### Scenario: Successful change
- **WHEN** a PUT stores a dropped file and returns 200
- **THEN** one `http.request` line is logged with the route template `/api/files`, status 200 and the duration

#### Scenario: Unknown path
- **WHEN** a request matches no route
- **THEN** its line shows the route as `unmatched`, not the requested path

#### Scenario: WebSocket ends
- **WHEN** a WebSocket connection closes
- **THEN** one line is logged with the route template, the close code and how long the connection lasted

### Requirement: Secrets and request contents are never logged
The backend SHALL NOT write a request's query string or raw path, a request or response body, a cookie or `Authorization` value, an access token, an MCP key or a download ticket to any log. An attribute whose name marks it as a secret (token, secret, key, ticket, authorization, cookie or password) SHALL be written as `***`. A message that contains a bearer value or a `token=` pair SHALL have that value masked.

#### Scenario: Ticket in the path
- **WHEN** a file is downloaded through `/api/files/download/<ticket>`
- **THEN** the access line shows the route template `/api/files/download/{ticket}` and the ticket value appears nowhere in the log

#### Scenario: Token in the query string
- **WHEN** a request carries an access token in its query string
- **THEN** no log line contains the query string

#### Scenario: Secret attribute
- **WHEN** code logs an attribute named `token`
- **THEN** the line holds `***` for it

## REMOVED Requirements

### Requirement: The terminal host logs the same way and carries the request ID
**Reason**: The terminal session host is removed, so there is no `terminal-host.jsonl` and no host-side `trace_id`.
**Migration**: None. The backend's own log file and request IDs are unchanged.
