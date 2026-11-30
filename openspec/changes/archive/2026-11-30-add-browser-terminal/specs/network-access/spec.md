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
capability. The token rule has two exceptions, each a credential for one thing only. A file-drop
download link, defined by the file-drop capability, is a single-use, short-lived link for one named
file that reaches nothing else. A terminal connection ticket is a single-use ticket, valid for at
most thirty seconds, that opens one portal session's live terminal connection and reaches nothing
else; it is issued only to a request that itself passed the token and device-proof checks, because
a browser can't send the token header when opening a live connection. The app's page shell (the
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

### Requirement: A single gateway is the network's only entry point
A containerized reverse-proxy gateway SHALL be the only component of the app that ever binds an
address reachable from other devices on the network. The API and the frontend SHALL each bind only
to the machine they run on, with no configuration able to change that. The gateway SHALL route
requests under one path prefix to the API and every other request to the frontend, so a device on
the network reaches both through one address and port. The gateway SHALL forward requests to the
API and frontend in a way that the API can distinguish from a same-machine request made directly
(for example, by adding a forwarded-for marker), so the API's existing local/remote distinction and
token requirement apply to every request the gateway relays without change. The gateway SHALL
terminate HTTPS for every connection from another device, using a self-signed certificate generated
for it, and SHALL NOT also listen for plain HTTP — HTTPS SHALL be its only listener. It SHALL
continue to forward requests to the API and frontend over plain HTTP, since both stay bound to
loopback on the same machine and are never reachable except through the gateway. The gateway SHALL
also forward a portal terminal's live connection to the API, with the same forwarded-for marker,
and SHALL keep it open while it is in use rather than closing it after an ordinary request timeout.
The session host that runs portal sessions SHALL bind only to the machine it runs on and SHALL be
reached only by the API.

#### Scenario: Gateway is the only network-reachable surface
- **WHEN** the API and frontend are running (without the gateway) and a device on the network tries
  to reach either directly
- **THEN** the connection is refused, because neither binds an address other devices can reach

#### Scenario: One address for both frontend and API
- **WHEN** a device on the network requests a data address under the gateway's path prefix for the
  API
- **THEN** the gateway forwards it to the API; a request for any other path is forwarded to the
  frontend

#### Scenario: Gateway-relayed requests are treated as remote
- **WHEN** the gateway forwards a request to the API on behalf of a device on the network
- **THEN** the API treats it as coming from another device and requires the access token, even
  though the gateway itself runs on the same machine as the API

#### Scenario: Gateway serves HTTPS, backend stays HTTP
- **WHEN** a device on the network connects to the gateway's address
- **THEN** the connection uses HTTPS with the gateway's self-signed certificate, even though the
  gateway's own requests to the API and frontend behind it are plain HTTP

#### Scenario: Terminal connection stays open through the gateway
- **WHEN** a paired phone has a portal terminal open through the gateway and no output is produced
  for ten minutes
- **THEN** the connection is still open and the next output reaches the phone

#### Scenario: Session host is not reachable from the network
- **WHEN** a device on the network tries to connect to the session host directly
- **THEN** the connection is refused, because the session host binds only to the machine it runs on
