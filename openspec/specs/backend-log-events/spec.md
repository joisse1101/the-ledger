# backend-log-events Specification

## Purpose

Defines which backend operations leave a named log event, what each event carries and what no event may carry, so the log answers "what did the app do, and why did it fail" for every area, not just for requests.

## Requirements

### Requirement: Every logged operation is a named event with key/value attributes
Each log line that records an operation SHALL carry an event name of the form `<area>.<action>` and its details as key/value attributes, and SHALL come from a logger named after its module. Attributes SHALL hold only identifiers, counts, sizes, durations, the names of changed settings and error types. Where the outcome of an operation can vary, the event SHALL carry a `result` attribute.

#### Scenario: Event shape
- **WHEN** a dropped file is stored
- **THEN** the log line has event `file_drop.upload`, attributes for the file name and size, and `result` `ok`, and no free-text `key=value` message

#### Scenario: Logger names the module
- **WHEN** any module of the backend logs, including the access line, the startup line and the service-error line of `backend-logging`
- **THEN** the line's logger name is that module's own dotted name

### Requirement: A change of state is logged once, after it succeeds
Every operation that changes stored or running state SHALL log exactly one INFO event when it has succeeded: a file stored, downloaded or deleted, a download link issued, a device paired, approved, rejected or revoked, a terminal session started or ended, an MCP key created or revoked, settings saved, a prompt answered, auto-approve switched, Remote mode requested on or off, a session or project deleted, and a rescan completed.

#### Scenario: Session deleted
- **WHEN** a session's transcript is deleted
- **THEN** one INFO event `session.delete` with the session ID and `result` `ok` is logged, and none is logged when the delete is refused

#### Scenario: Remote mode switched
- **WHEN** Remote mode is switched on from the dashboard
- **THEN** one INFO event `remote.enable` is logged with the request's `trace_id`

### Requirement: A refused or failed operation logs why
An operation that is refused, skipped or fails SHALL log one event at WARNING for an expected refusal or skipped data (a full disk, a refused pairing proof, an unreadable state file, a skipped entry, an unreachable terminal host, a failed worktree add) and at ERROR for an unexpected failure, with `result` naming the reason and the error type as an attribute. An unexpected failure SHALL include its traceback.

#### Scenario: Disk full
- **WHEN** a file upload fails because the disk is full
- **THEN** a WARNING event `file_drop.upload` with `result` `disk_full` is logged and the caller still receives its 507 response

#### Scenario: Unreadable state file
- **WHEN** the paired-device file cannot be read at startup
- **THEN** a WARNING event `device_store.unreadable` names the file and the error type

#### Scenario: Unexpected failure
- **WHEN** Remote mode fails with an exception nobody planned for
- **THEN** an ERROR event `remote.failed` carries the traceback

### Requirement: File-drop events carry names and sizes, never contents or links
The file drop SHALL log `file_drop.upload`, `file_drop.download`, `file_drop.delete` and `file_drop.link_issued` with the file name (and size for an upload). A download ticket that is expired, used or unknown SHALL log WARNING `file_drop.ticket_refused` without the ticket value.

#### Scenario: Refused ticket
- **WHEN** a device opens a download link that was already used
- **THEN** a WARNING event `file_drop.ticket_refused` is logged and the ticket value appears nowhere in the line

### Requirement: Device pairing events carry identifiers only
Device pairing SHALL log `device_pairing.request`, `.approve`, `.reject`, `.revoke` and `.proof_refused` with the request or device identifier, and the device store SHALL log `device_store.unreadable` and `device_store.entry_skipped`. The short pairing code SHALL NOT be logged, because it is the code a person compares across two screens.

#### Scenario: Pairing requested
- **WHEN** a phone asks to pair
- **THEN** `device_pairing.request` is logged with the request ID and no pairing code

### Requirement: Terminal events name the session, target and caller
Terminal activity SHALL log `terminal.start` (session, target, mode, caller), `terminal.end`, `terminal.create_worktree`, `terminal.live_lookup_failed` and `terminal.relay_closed`. A failed worktree add SHALL log `git_worktree.add_failed` with the exit code. No event SHALL contain terminal output or typed input.

#### Scenario: Session started
- **WHEN** a paired phone starts a terminal session
- **THEN** `terminal.start` carries the session ID, target ID, mode and who started it

### Requirement: The terminal host logs its lifecycle as events
The session host SHALL log `terminal_host.idle_exit`, `terminal_host.shutdown_requested` and, for each session, `terminal.session_started`, `terminal.session_ended`, `terminal.cleared`, `terminal.input` and `terminal.decision` as named events with the session ID. The host's `terminal_host.control` line and its `trace_id` are required by `backend-logging` and are not changed here.

#### Scenario: Host exits when idle
- **WHEN** the host has had no sessions for its idle time and stops
- **THEN** `terminal_host.idle_exit` is logged in `terminal-host.jsonl`

### Requirement: The terminal host logs what goes wrong as warnings
The session host SHALL log `terminal.spawn_failed`, `terminal.server_info_failed`, `terminal.process_error`, `terminal.end_step_failed`, `terminal.exit_timeout`, `terminal.kill_failed`, `terminal.tree_kill_failed` and a failed `terminal.input` or `terminal.decision` at WARNING, with the error type or exit code and never the error's text, the input or the answers.

#### Scenario: Input the client refuses
- **WHEN** the host cannot pass a message to Claude
- **THEN** a WARNING `terminal.input` names the session, the operation and `result` `failed`, and does not hold the message

### Requirement: MCP keys and tool calls are logged without secrets or data
The MCP server SHALL log `mcp_key.create` and `mcp_key.revoke` with the key ID, `mcp_key.unreadable` and `mcp_key.entry_skipped` for the key store, and one `mcp.tool_call` per tool call with the tool name, the key ID (or `local`), the duration and `result`. No event SHALL contain a key value, a tool argument value or a tool result.

#### Scenario: Tool call
- **WHEN** an MCP client lists sessions through a key
- **THEN** one `mcp.tool_call` event names the tool, the key ID, the duration and `result` `ok`, and holds no session data

### Requirement: Settings and widget events name what changed, not the values
Saving settings SHALL log `settings.save` with the names of the settings that changed and not their values. A refused save SHALL log WARNING `settings.save_refused`. An unreadable settings file or a skipped value SHALL log `settings.unreadable` or `settings.value_skipped` with the setting's name and the reason. A failure to open the widget's workouts folder SHALL log `widget.workouts_open_failed`.

#### Scenario: Saved
- **WHEN** the user changes the break timer length
- **THEN** `settings.save` lists the changed setting's name and not the new number

### Requirement: Prompt and auto-approve events never carry the tool's input
Answering a pending prompt SHALL log `prompt.answer` with the session ID, prompt ID and decision kind, and not the answers or the reason text. An automatic approval SHALL log `prompt.auto_approved` with the session ID and tool name. Switching auto-approve SHALL log `auto_approve.set` with the session ID and the new state. No event SHALL contain a tool's input.

#### Scenario: Denied with a reason
- **WHEN** the user denies a prompt and types a reason
- **THEN** `prompt.answer` records the decision `deny` and the reason text appears nowhere in the log

### Requirement: Remote mode events never carry the token or sign-in code
Switching Remote mode SHALL log `remote.enable` or `remote.disable` when requested, an unexpected gateway failure SHALL log ERROR `remote.failed` with the step, a gateway that does not stop cleanly SHALL log WARNING `remote.compose_down_failed`, and issuing a sign-in code SHALL log `remote.sign_in_code_issued` with the number of addresses. No event SHALL contain the access token, a sign-in link or a QR image.

#### Scenario: Sign-in code issued
- **WHEN** the PC's dashboard shows the sign-in QR codes
- **THEN** `remote.sign_in_code_issued` records how many addresses were offered and no token or link

### Requirement: Session, project and snapshot events record deletes and rescans
Deleting a session SHALL log `session.delete`, opening its repo window `session.open_repo`, and deleting a project `project.delete` with the number of transcript folders removed and the project folder's last name segment, never its full path. Every rescan SHALL log `snapshot.rescan` with its trigger (startup, timer or manual) and its duration, and a failed background rescan SHALL log ERROR `snapshot.refresh_failed`.

#### Scenario: Project deleted
- **WHEN** a project is deleted
- **THEN** `project.delete` records how many transcript folders were removed and the folder's last name, and not the full path

#### Scenario: Background rescan fails
- **WHEN** the timed rescan raises an error
- **THEN** ERROR `snapshot.refresh_failed` carries the traceback and the timer keeps running

### Requirement: Read-only operations log no event of their own
A route or service that only reads or lists (the session list, a project list, the overview, polled live data, a file list) SHALL NOT log an event of its own. The access line from `backend-logging` is its only record.

#### Scenario: List files
- **WHEN** the file list is fetched
- **THEN** the only line logged for the request is its `http.request` access line

### Requirement: What no event may contain
No log event SHALL contain a transcript's text, a file's contents, a tool's input, an access token, an MCP key value, a download or terminal ticket, the device pairing code or a sign-in code. A path under a user's folders SHALL be reduced to its last name segment unless the event is a failure that cannot be diagnosed without the full path.

#### Scenario: Worktree failure
- **WHEN** a worktree add fails
- **THEN** the WARNING event may carry the path because the failure cannot be diagnosed without it, and carries no other personal data

#### Scenario: Normal event
- **WHEN** any success event names a project folder
- **THEN** it carries the folder's last name segment only

### Requirement: An exception's message is not an attribute
An event added by this change SHALL NOT carry an exception's message text as an attribute, because it can hold a user's path. It carries `error_type` instead. Two events of `backend-logging` are the documented exceptions: `request.service_error` carries `error_message`, the text the client already receives, and `log.file_unavailable` carries the log folder's path and the error text, because the problem cannot be diagnosed without them.

#### Scenario: Unreadable state file
- **WHEN** a state file cannot be read because of an `OSError`
- **THEN** the WARNING event carries `error_type` and the file's last name segment, and not the error's message
