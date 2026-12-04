# Spec Delta

## MODIFIED Requirements

### Requirement: Other devices must present an access token for data
A request to any of the app's data endpoints (session, project, overview, and live data; refresh;
answering a live session's pending prompt; opening a session's repo window; portal terminal
sessions and the device list) that comes from anywhere other than the machine the app runs on SHALL
be refused, with no dashboard data returned and no action taken, unless it carries the app's access
token. Requests from the same machine SHALL NOT need a token. A refused request SHALL receive an
unauthorized response with a short message telling the user to open the address printed when the
server started. Delete actions and switching Remote mode follow the stricter, local-only rules
defined by "Delete actions require a local request" and "Switching Remote mode requires a local
request" instead of this token rule. Whether another device may see or answer a pending prompt at
all additionally depends on Remote mode, defined by the remote-session-control capability. Portal
terminal sessions additionally need a paired device's proof, defined by the device-pairing
capability. The token rule has three exceptions, each a credential for one thing only. A file-drop
download link, defined by the file-drop capability, is a single-use, short-lived link for one named
file that reaches nothing else. A terminal connection ticket is a single-use ticket, valid for at
most thirty seconds, that opens one portal session's live terminal connection and reaches nothing
else; it is issued only to a request that itself passed the token and device-proof checks, because
a browser can't send the token header when opening a live connection. An MCP key, defined by the
mcp-server capability, is a lasting named key that opens the MCP endpoint `/api/mcp` and reaches
nothing else; the access token in turn does not open that endpoint. The app's page shell (the
files that render the empty dashboard before any data loads) is not itself gated by the token — see
the following requirement.

#### Scenario: No token from another device
- **WHEN** a phone on the network requests any data address without the token
- **THEN** it receives an unauthorized response and none of the app's data

#### Scenario: Wrong token
- **WHEN** a phone requests data with an incorrect token
- **THEN** it receives an unauthorized response and none of the app's data

#### Scenario: Same machine needs no token
- **WHEN** a browser on the machine running the app requests data from localhost with no token
- **THEN** the data is returned normally

#### Scenario: Request relayed by a proxy or tunnel
- **WHEN** a data request reaches the app from the same machine but carries a marker that it was
  forwarded on behalf of another client, as a tunnel or reverse proxy running on the machine would
  add
- **THEN** it is treated as coming from another device and needs the token

#### Scenario: Delete requires the token too
- **WHEN** a device on the network sends a delete request for a session or project without the token
- **THEN** it is refused and nothing is deleted

#### Scenario: Prompt-answer and open-repo actions require the token too
- **WHEN** a device on the network sends a prompt-answer or open-repo-window request without the
  token
- **THEN** it is refused and no action is taken

#### Scenario: A file download link needs no token but nothing else does
- **WHEN** a phone without the token opens a valid file-drop download link, and then requests any
  other data address
- **THEN** the link returns its one file, and every other request is refused as unauthorized

#### Scenario: A terminal ticket opens one connection once
- **WHEN** a paired phone uses a terminal connection ticket to open a session's live connection,
  and then tries the same ticket again or after thirty seconds
- **THEN** the first connection opens to that one session, and the reuse is refused

#### Scenario: A live connection without a ticket is refused
- **WHEN** a device opens a live connection to the app without a valid terminal ticket, from the
  network or from the machine itself
- **THEN** the connection is refused before any terminal output is sent

#### Scenario: An MCP key opens the MCP endpoint and nothing else
- **WHEN** a laptop on the network, with Remote mode on, sends a valid MCP key to `/api/mcp` and
  then to any other data address
- **THEN** the MCP call is served, and every other request is refused as unauthorized
