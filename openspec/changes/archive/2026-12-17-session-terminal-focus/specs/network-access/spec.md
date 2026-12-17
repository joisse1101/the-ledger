## ADDED Requirements

### Requirement: Focusing a terminal is local only
`POST /api/sessions/{id}/focus-terminal` SHALL refuse any request that is not local with 403, whatever token it carries, and SHALL need the `X-Requested-With` header like every non-GET request.

#### Scenario: Remote device
- **WHEN** a device on the network with a valid token posts to the route
- **THEN** the answer is 403 and no window is touched
