# backend-logging Specification

## Purpose

Gives the backend a record of what it did and why it failed: every request leaves a traceable line, every failure is logged with context, and no secret is ever written. The record is kept on disk after the console window closes.

## Requirements

### Requirement: Logs go to the console and to a rotating file in the data folder
The backend SHALL write each log line to the console in a readable form and to a JSON-lines file (one JSON object per line) named `backend.jsonl` in a `logs` folder inside its `.ledger` state folder, so the setting that moves the data folder moves the logs too. A `LEDGER_LOG_DIR` setting SHALL name another folder and win. Each file SHALL stop growing at 5 MB and keep 5 older files.

#### Scenario: Default location
- **WHEN** the backend starts with no log setting
- **THEN** it writes `backend.jsonl` under `.ledger/logs` in the data folder and nothing under the repo's source folders

#### Scenario: Log folder setting
- **WHEN** the backend starts with `LEDGER_LOG_DIR` naming an empty folder
- **THEN** `backend.jsonl` is created in that folder and no log file is created in the data folder

#### Scenario: File reaches its limit
- **WHEN** `backend.jsonl` grows past 5 MB
- **THEN** it is renamed to an older file, a new `backend.jsonl` starts, and at most 5 older files remain

### Requirement: Each file record follows the OpenTelemetry log data model
Each line in the log file SHALL be one JSON object with `timestamp` (UTC, ISO 8601), `severity_text`, `severity_number` (the OpenTelemetry number: DEBUG 5, INFO 9, WARN 13, ERROR 17, CRITICAL 21), `body` (the message), `attributes` (key/value pairs, including an `event` name when the line records an event), and `resource` (`service.name`, the copy's role, stable or dev, and `service.version` when the copy has a version). A line written while serving a request SHALL also carry `trace_id`.

#### Scenario: A line from a request
- **WHEN** a route logs a warning while serving a request
- **THEN** the file gets one JSON line with severity text `WARNING`, severity number 13, the message as `body`, its key/value pairs under `attributes`, the resource fields, and the request's `trace_id`

#### Scenario: A line outside any request
- **WHEN** the background refresh logs an error
- **THEN** the line has the same fields without `trace_id`

#### Scenario: Exception detail
- **WHEN** a line is logged with an exception
- **THEN** the exception type, message and traceback appear in that line's attributes

### Requirement: Every request gets a request ID that appears on its log lines and in its response
The backend SHALL give each HTTP request and WebSocket connection a request ID of 32 lowercase hexadecimal characters, use it as the `trace_id` of every line the request causes, and return it in an `X-Request-ID` response header, including on refused requests and on a 500 caused by an unhandled exception. A caller's `X-Request-ID` SHALL be kept only when it already has that form; any other value SHALL be replaced by a new ID.

#### Scenario: Generated ID
- **WHEN** a request arrives without an `X-Request-ID` header
- **THEN** the response carries a new 32-hex ID and every log line for that request carries the same value as `trace_id`

#### Scenario: Valid caller ID
- **WHEN** a request arrives with an `X-Request-ID` of 32 lowercase hex characters
- **THEN** that value is used as the request ID and returned

#### Scenario: Unusable caller ID
- **WHEN** a request arrives with an `X-Request-ID` that is not 32 hex characters
- **THEN** it is ignored and a new ID is generated

#### Scenario: Refused request
- **WHEN** another device sends a request that the security checks refuse
- **THEN** the refusal response still carries an `X-Request-ID` and the refusal is logged under that ID

#### Scenario: Unhandled exception
- **WHEN** a route raises an unexpected exception and the caller receives a 500
- **THEN** that 500 response carries the same `X-Request-ID` as the ERROR line that logged the exception, and its body is unchanged

### Requirement: Every request ends with one access line
The backend SHALL log one line per HTTP request when it ends, with event `http.request` and attributes for the method, the route template (for example `/api/files/{name}`, or `unmatched` when no route matched), the status, the duration in milliseconds, and whether the caller was local. A WebSocket connection SHALL log one line when it ends, with the route template, the close code and the duration.

#### Scenario: Successful change
- **WHEN** a PUT stores a dropped file and returns 200
- **THEN** one `http.request` line is logged with the route template `/api/files`, status 200 and the duration

#### Scenario: Unknown path
- **WHEN** a request matches no route
- **THEN** its line shows the route as `unmatched`, not the requested path

#### Scenario: WebSocket ends
- **WHEN** a terminal WebSocket connection closes
- **THEN** one line is logged with the route template, the close code and how long the connection lasted

### Requirement: An access line's level follows its outcome
An `http.request` line SHALL be ERROR for a 5xx status and WARNING for a 4xx status. Any other status SHALL be INFO for a request that is not a GET or HEAD, and DEBUG for a GET or HEAD, so the dashboard's constant polling stays out of the default level.

#### Scenario: Successful poll
- **WHEN** the dashboard's live list is fetched with a GET and returns 200
- **THEN** its line is logged at DEBUG and does not appear at the default level

#### Scenario: Successful change
- **WHEN** a DELETE succeeds with status 200
- **THEN** its line is logged at INFO

#### Scenario: Client error
- **WHEN** a route returns 404
- **THEN** its line is logged at WARNING

#### Scenario: Server error
- **WHEN** a route returns 500
- **THEN** its line is logged at ERROR

### Requirement: Failures are always logged with the request ID
The backend SHALL log at ERROR every unhandled exception raised while serving a request, with its traceback and the request ID, and every service error that becomes a 5xx response, with the error's type and message. The access line of a request refused by the security checks SHALL name the reason (for example missing token, non-loopback host, missing header, or a browser calling the MCP address) and SHALL NOT contain the credential that was presented.

#### Scenario: Unhandled exception
- **WHEN** a route raises an unexpected exception
- **THEN** an ERROR line with the traceback and the request ID is written, and the caller still receives a 500 response

#### Scenario: Service error mapped to 500
- **WHEN** a service raises an operation-failed error that is returned as a 500
- **THEN** an ERROR line names the error type and message and carries the request ID

#### Scenario: Wrong token
- **WHEN** another device sends a wrong access token
- **THEN** the access line is a WARNING with status 401 and a reason naming the failed token check, and the token value appears nowhere in the line

### Requirement: Secrets and request contents are never logged
The backend SHALL NOT write a request's query string or raw path, a request or response body, a cookie or `Authorization` value, an access token, an MCP key, a download ticket or a terminal ticket to any log. An attribute whose name marks it as a secret (token, secret, key, ticket, authorization, cookie or password) SHALL be written as `***`. A message that contains a bearer value or a `token=` pair SHALL have that value masked.

#### Scenario: Ticket in the path
- **WHEN** a file is downloaded through `/api/files/download/<ticket>`
- **THEN** the access line shows the route template `/api/files/download/{ticket}` and the ticket value appears nowhere in the log

#### Scenario: Token in the query string
- **WHEN** a WebSocket opens with a ticket in the query string
- **THEN** no log line contains the query string

#### Scenario: Secret attribute
- **WHEN** code logs an attribute named `token`
- **THEN** the line holds `***` for it

### Requirement: The log level is settable and defaults to INFO
The backend SHALL log at INFO and above by default and SHALL accept a `LEDGER_LOG_LEVEL` setting naming DEBUG, INFO, WARNING, ERROR or CRITICAL. A value that is not one of these SHALL leave the level at INFO and be reported in a WARNING line at startup. The level SHALL apply to the console and to the file.

#### Scenario: Debug requested
- **WHEN** the backend starts with `LEDGER_LOG_LEVEL=DEBUG`
- **THEN** the successful polled requests also appear in the file

#### Scenario: Bad value
- **WHEN** the backend starts with `LEDGER_LOG_LEVEL=loud`
- **THEN** it logs at INFO and writes one WARNING line saying the value was not understood

### Requirement: Startup is recorded
The backend SHALL log one INFO line when it starts, with event `app.start`, naming the process ID, the copy's role (stable or dev), its version when it has one, the effective log level and the log file's path.

#### Scenario: Dev copy starts
- **WHEN** a dev copy of the backend starts
- **THEN** one `app.start` line names role `dev`, the process ID, the level and the path of `backend.jsonl`

### Requirement: Logging is set up once per process and never stops the app
The backend SHALL set logging up exactly once in the process that serves requests, including the child process that reload mode starts, so no line is written twice. A failure to open or write the log file SHALL NOT stop the backend or fail a request, and console logging SHALL continue.

#### Scenario: Reload mode
- **WHEN** the backend runs with the reload option and the code changes
- **THEN** the restarted server writes each line once

#### Scenario: Unwritable log folder
- **WHEN** the log folder cannot be created or written
- **THEN** the backend still starts, the console shows the problem once, and requests are served

### Requirement: The terminal host logs the same way and carries the request ID
The terminal session host SHALL write its logs through the same format to `terminal-host.jsonl` in the same folder as the backend's, never to the backend's file. A request that makes the backend call the host SHALL pass its request ID, and the host's lines for that call SHALL carry it as `trace_id`.

#### Scenario: Host starts a session
- **WHEN** a request makes the backend ask the host to start a terminal session
- **THEN** the host's line for that call is in `terminal-host.jsonl` and has the same `trace_id` as the backend's lines for that request

#### Scenario: Host output no longer lost
- **WHEN** the host logs a line while running detached with no console
- **THEN** the line is in `terminal-host.jsonl`

### Requirement: Tests never write to the real log folder
The test suite SHALL point the log folder at a temporary folder for every test, so no test creates, reads or rotates a log file in the real data folder.

#### Scenario: Backend started in a test
- **WHEN** a test starts the app with its startup hooks running
- **THEN** any log file it produces is under the test's temporary folder
