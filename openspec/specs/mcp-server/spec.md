# mcp-server Specification

## Purpose

Lets an MCP client, such as Claude Code, read a Ledger copy's session data as tools: the same projects, sessions, stats and messages the dashboard shows. It is reachable from the machine itself freely and from other devices with a named key.

## Requirements

### Requirement: Each copy serves its own MCP endpoint
Every running copy of the app, stable or dev, SHALL serve an MCP endpoint at `/api/mcp` on its backend's address, over the streamable HTTP transport. The endpoint SHALL be available whenever that backend runs, with no separate start step, and SHALL read only that copy's data.

#### Scenario: Stable and dev copies answer from their own data
- **GIVEN** a stable copy and a dev copy are both running, each with different sessions recorded
- **WHEN** a client lists sessions through each copy's `/api/mcp`
- **THEN** each returns only the sessions of its own copy

#### Scenario: Endpoint exists as soon as the backend starts
- **WHEN** the backend has started and a local client calls `/api/mcp` to list its tools
- **THEN** the tool list is returned without any other step being taken

### Requirement: The MCP tools only read
The endpoint SHALL offer only tools that read data, except `log_checkpoint` and `save_handover`, with which a live session on this PC adds its own note or handover. No tool SHALL delete, change settings, answer a prompt, switch Remote mode, open a window, or change any other stored state than a key's last-used time.

#### Scenario: No action tools are listed
- **WHEN** a client lists the endpoint's tools
- **THEN** every tool except those two reads data, and only those two lack the read-only annotation

### Requirement: Listing projects
The endpoint SHALL offer a tool that lists the copy's projects with the same fields and figures the Projects page shows for each.

#### Scenario: Projects match the dashboard
- **WHEN** a client calls the list-projects tool
- **THEN** it receives every project the Projects page shows, with the same figures

### Requirement: Listing sessions with filters
The endpoint SHALL offer a tool that lists sessions filtered by any of project, git branch, worktree, Claude Code version and a text search, sorted by any field the Sessions page sorts by, in either direction, and paged by offset and a limit of at most 200. Each page SHALL report the total number of matching sessions. Each listed session SHALL carry the id of its parent session, or none for a top-level session.

#### Scenario: Sessions of one project and branch
- **WHEN** a client lists sessions with project `the-ledger` and branch `feat/ledger-mcp`
- **THEN** only sessions recorded in that project on that branch are returned, with the total that match

#### Scenario: Paging through a long list
- **GIVEN** 250 sessions match
- **WHEN** a client asks for limit 200 at offset 0, then limit 200 at offset 200
- **THEN** it receives 200 sessions, then the remaining 50, and both pages report a total of 250

#### Scenario: Limit above the maximum
- **WHEN** a client asks for a limit above 200
- **THEN** the tool returns an error saying the limit is too large and returns no sessions

#### Scenario: Child session in a list
- **WHEN** a client lists sessions and one of them is a child of `mock-session-a`
- **THEN** that session's entry carries `mock-session-a` as its parent session id

### Requirement: Getting one session
The endpoint SHALL offer a tool that returns one session's summary and details, the same data the dashboard's session detail shows, given its session id. That includes its parent session id, its subagents with their type, model, times and estimated cost, and the ids of its child sessions. An id that is not well-formed (letters, digits and dashes only) or names no recorded session SHALL return an error and no data.

#### Scenario: Known session
- **WHEN** a client asks for a recorded session by its id
- **THEN** it receives that session's summary and details

#### Scenario: Session with helpers
- **WHEN** a client asks for a session that started one subagent and one child session
- **THEN** the result lists the subagent with its estimated cost and the child session's id

#### Scenario: Malformed id
- **WHEN** a client asks for a session with the id `../secrets`
- **THEN** the tool returns an error and reads no file

### Requirement: Overview stats
The endpoint SHALL offer a tool that returns the overview stats for a time range, optionally for one project, grouped by any grouping the Overview page offers. The figures SHALL equal what the Overview page shows for the same choices.

#### Scenario: Stats for one project in a range
- **WHEN** a client asks for the last 7 days' stats for project `the-ledger`
- **THEN** it receives the same figures the Overview page shows for that range and project

### Requirement: Live sessions
The endpoint SHALL offer a tool that lists the sessions currently live, with the same state the Live page shows for each.

#### Scenario: A running session is listed
- **GIVEN** a Claude Code session is running on the machine
- **WHEN** a client calls the live-sessions tool
- **THEN** that session is listed with its current state

### Requirement: Reading a session's messages
The endpoint SHALL offer a tool that returns a session's messages in order, paged by offset and a limit of at most 200, with each page reporting whether more messages follow. By default it SHALL return only text the user typed and text Claude wrote in reply, and leave out tool calls, tool results, thinking and system entries.

#### Scenario: Default read leaves out tool activity
- **GIVEN** a session in which the user asked a question, Claude ran two tools, then answered
- **WHEN** a client reads its messages without options
- **THEN** it receives the user's question and Claude's answer, and no tool calls or tool results

#### Scenario: Paging through messages
- **WHEN** a client reads a session's messages with limit 50 at offset 0
- **THEN** it receives at most 50 messages and is told whether more follow

#### Scenario: Unknown session
- **WHEN** a client reads messages for a session id that names no recorded session
- **THEN** the tool returns an error and no messages

#### Scenario: Transcript no longer on disk
- **GIVEN** a session the app still lists, whose transcript file Claude Code has since removed
- **WHEN** a client reads its messages
- **THEN** the tool returns an error saying its messages are no longer available

### Requirement: Tool activity only on request
When the caller sets `include_tool_results` to true, the messages tool SHALL also return each tool call, with the tool's name and input, and each tool result, in their place in the conversation. A single text, input or result longer than the size limit SHALL be cut to that limit and marked as cut.

#### Scenario: Tool calls and results included
- **GIVEN** a session in which Claude ran a tool between the user's question and the answer
- **WHEN** a client reads its messages with `include_tool_results` true
- **THEN** the tool call and its result appear between the question and the answer

#### Scenario: A very long result is cut
- **WHEN** a tool result is longer than the size limit and the client asked for tool results
- **THEN** the result is returned cut to the limit and marked as cut

### Requirement: The same machine needs no key
A request to `/api/mcp` from the machine running the app SHALL be served without any key or token, under the same locality test and loopback-host rule as the rest of the API.

#### Scenario: Local client with no key
- **WHEN** Claude Code on the machine running the app calls `http://localhost:<port>/api/mcp` with no key
- **THEN** the call is served

#### Scenario: Local request naming another host
- **WHEN** a request from the same machine names a host other than localhost or a loopback address
- **THEN** it is refused

### Requirement: Other devices need an MCP key
A request to `/api/mcp` from any other device SHALL be served only when it carries a valid, unrevoked MCP key of this copy as `Authorization: Bearer <key>` and Remote mode is on. Otherwise it SHALL receive an unauthorized response and no data. The current access token SHALL NOT open `/api/mcp`.

#### Scenario: Valid key while Remote mode is on
- **GIVEN** Remote mode is on and the user created a key named `laptop`
- **WHEN** Claude Code on the laptop calls `/api/mcp` through the gateway with that key
- **THEN** the call is served

#### Scenario: Valid key while Remote mode is off
- **GIVEN** a valid key exists and Remote mode is off
- **WHEN** a request from another device reaches `/api/mcp` with that key, for example through a tunnel on the machine
- **THEN** it is refused as unauthorized

#### Scenario: Access token at the MCP endpoint
- **WHEN** a device sends the current access token, not an MCP key, to `/api/mcp`
- **THEN** it is refused as unauthorized

#### Scenario: Revoked key
- **WHEN** a device calls `/api/mcp` with a key that was revoked
- **THEN** it is refused as unauthorized and no data is returned

#### Scenario: Another copy's key
- **WHEN** a device calls the stable copy's `/api/mcp` with a key created in a dev copy
- **THEN** it is refused as unauthorized

### Requirement: MCP keys are named, shown once and stored as hashes
Each copy SHALL keep its own list of MCP keys, each with a name, the time it was created and the time it was last used. A new key SHALL be random, of at least 256 bits, and its full value SHALL be shown only once, when it is created. Only a hash of the key SHALL be stored, so the stored list cannot be used as keys. The list SHALL survive restarts and Remote mode turning off and on.

#### Scenario: Key shown only at creation
- **WHEN** the user creates a key named `laptop` and later lists the keys
- **THEN** the creation shows the full key once, and the later list shows the name and times but not the key

#### Scenario: Stored file holds no usable key
- **WHEN** someone reads the copy's stored key list
- **THEN** it holds names, times and hashes, and none of them works as a key

#### Scenario: Keys survive a restart
- **WHEN** the app restarts and Remote mode is turned on again
- **THEN** a key created before the restart still works

#### Scenario: Last used is recorded
- **WHEN** a device makes a call with the key `laptop`
- **THEN** that key's last-used time is updated

### Requirement: Keys are managed only from the machine running the app
Listing, creating and revoking MCP keys SHALL be refused unless the request comes from the machine the app runs on, using the same locality test as Settings. A token, a device credential or an MCP key SHALL NOT change that. Revoking a key SHALL make it stop working at once, without a restart.

#### Scenario: Another device tries to create a key
- **WHEN** a signed-in phone, or a device holding a valid MCP key, asks to create or list keys
- **THEN** it is refused, and no key is created or shown

#### Scenario: Revoking one key
- **GIVEN** keys named `laptop` and `desktop` exist
- **WHEN** the user revokes `laptop`
- **THEN** the very next call with `laptop` is refused, and `desktop` still works

### Requirement: Browser pages cannot call the MCP endpoint
`/api/mcp` SHALL NOT need the `X-Requested-With` header. It SHALL refuse any request that carries an `Origin` header, and any `POST` whose body is not declared as JSON, so that a web page in a browser cannot call it, from this machine or another.

#### Scenario: A web page posts to the local endpoint
- **WHEN** a page from another site, open in a browser on the machine, posts to `http://localhost:<port>/api/mcp`
- **THEN** the request is refused and no tool runs

#### Scenario: An MCP client without the custom header
- **WHEN** Claude Code posts a JSON tool call to `/api/mcp` with no `X-Requested-With` header and no `Origin` header
- **THEN** the call is served, subject to the key rules

### Requirement: Startup shows how to connect
When the backend starts, it SHALL print the copy's local MCP address and a ready-to-run `claude mcp add` command for it. The command SHALL name the server `ledger` for the stable copy and `ledger-dev` for a dev copy. It SHALL NOT print any MCP key.

#### Scenario: Stable copy starts
- **WHEN** the stable copy's backend starts on port 8501
- **THEN** it prints `http://localhost:8501/api/mcp` and a `claude mcp add` command naming the server `ledger` with that address

#### Scenario: Dev copy starts
- **WHEN** a dev copy's backend starts on port 8510
- **THEN** it prints its own address and a command naming the server `ledger-dev`

### Requirement: list_live_sessions reports the typed status
The `list_live_sessions` tool SHALL return, for each session, the typed `status` (absent when it cannot be read), its `status_label`, `status_raw`, `waiting_for` and `quiet_minutes`, the same values `/api/live` returns, and SHALL NOT return the registry word as `status`. Wherever a tool takes a status filter it SHALL accept `all`, `ongoing`, `handed-over` and `ended`, and SHALL accept `completed` as `ended`.

#### Scenario: Background shell session
- **WHEN** a session's registry status is `shell`
- **THEN** the tool returns status `working-in-background`

#### Scenario: Old filter word
- **WHEN** a caller filters by `completed`
- **THEN** the result is the same as for `ended`

### Requirement: log_checkpoint tool
The MCP server SHALL offer `log_checkpoint(session_id, note)`, which saves the note as a checkpoint with source `session`. It SHALL accept only a local caller, only a session that is live now, and, when the request carries an `X-Ledger-Session` header, only the session that header names. It SHALL be registered without the read-only annotation.

#### Scenario: A session writes its own note
- **WHEN** a local caller logs a note for a live session
- **THEN** a checkpoint with source `session` is saved

#### Scenario: Another session or a remote key
- **WHEN** the header names a different session, the caller is remote, or the session is not live
- **THEN** the call is an error and nothing is saved

### Requirement: get_progress_report returns the progress report
The server SHALL offer a read-only tool `get_progress_report` taking `time_range` (`day`, `week` or `month`) or `months` (`YYYY-MM`), optional `projects` and `include_ongoing`. It SHALL return the same Markdown as the dashboard's Copy as text for the same range and projects, plus the structured list.

#### Scenario: Same text as the dashboard
- **WHEN** the tool and `GET /api/progress-report` are called with the same range and projects
- **THEN** their `markdown` values are equal

#### Scenario: Bad range
- **WHEN** the range is not one of the allowed values
- **THEN** the tool reports an error

### Requirement: No tool starts a Claude run
The server SHALL offer no tool that estimates or starts a Claude run (summary, handover or report summaries). `get_progress_report` SHALL stay read-only and SHALL NOT call Claude.

#### Scenario: Tool list
- **WHEN** a client lists the tools
- **THEN** none of them starts a Claude run

### Requirement: An MCP key opens only the MCP endpoint
An MCP key SHALL be accepted only at `/api/mcp`. Every other address of the app SHALL treat a request that carries only an MCP key as carrying no credential.

#### Scenario: Key used on a dashboard route
- **WHEN** a device sends a valid MCP key to `GET /api/transcripts`
- **THEN** it is refused as unauthorized

### Requirement: get_follow_up_trace tool
The server SHALL offer a read-only tool `get_follow_up_trace(number)` that returns the follow-up (number, kind, title, status, project), the session that continues it, and its steps oldest first, each with its kind, time, how it was found, session id, session title and handover file name, plus the same facts as text. It SHALL return no handover text and SHALL change nothing.

#### Scenario: Continued handover
- **WHEN** a tool asks for a handover that a new session continued
- **THEN** it gets the status Done, the new session's id and the handover and pickup steps

#### Scenario: Unknown number
- **WHEN** no follow-up has that number
- **THEN** the tool reports an error

#### Scenario: Read only
- **WHEN** the tool is called before the Ledger noticed a pickup
- **THEN** it returns the stored steps and records nothing

### Requirement: save_handover tool
The server SHALL offer `save_handover(session_id, file_name, note)`, which saves a handover file from that session's project memory folder as the session's handover, makes or updates its follow-up, and returns the follow-up's number and title. It SHALL accept only a caller on this PC, only a session that is live now and, when the request names its own session, only that one. It SHALL NOT start a Claude run and SHALL be registered without the read-only annotation.

#### Scenario: Saved
- **WHEN** a live session saves its handover file
- **THEN** a Waiting Handover follow-up exists and its number is returned

#### Scenario: Same file again
- **WHEN** the session saves again while its handover is Waiting
- **THEN** the same follow-up is updated and there is no second one

#### Scenario: Another session or a remote key
- **WHEN** the caller is remote, names another session, or the session is not live
- **THEN** the call is an error and nothing is saved

### Requirement: save_handover reads only a handover file
The tool SHALL read only a file directly inside that session's project memory folder whose name starts with `handover-` and ends with `.md`. A path, a link that leads elsewhere, a missing, an empty or a too long file SHALL be an error that says which, and nothing SHALL be saved.

#### Scenario: Path instead of a name
- **WHEN** the file name holds a folder or `..`
- **THEN** the call is an error and no file is read

#### Scenario: Too long
- **WHEN** the file is longer than 8,000 characters
- **THEN** the call is an error that names the limit

### Requirement: get_follow_up_trace names the linked issues
The follow-up that `get_follow_up_trace` returns SHALL carry the list of its linked issues, each with its link, whether it is on GitHub or GitLab, its server, repo, number, last known status and check time, and the text form SHALL name each of them. The answer SHALL NOT carry an issue's title, because other people write it. There SHALL be no field with a single link.

#### Scenario: Two linked issues
- **WHEN** a tool asks for a follow-up with two linked issues
- **THEN** it gets a list with both, without their titles

#### Scenario: No linked issue
- **WHEN** a tool asks for a follow-up without linked issues
- **THEN** the list is empty
