# Backend: logging

This page explains how the backend writes its log lines: the shape of one record, how a caller logs an event with key/value pairs, and which values are masked before anything is written. Terms such as "request ID" are explained where they first appear.

> Requirements live in `openspec/specs/backend-logging/spec.md`. This page describes how the code meets them, not what it must do. It covers the record, its redaction, the files, level and rotation, the request ID and access lines, what is always logged, the convention for naming and writing events, startup and reload mode, and the terminal host. The catalog of events per area is filled in as each area of the backend moves to events (see [Catalog](#catalog)).

## Where the code lives

Everything the whole backend logs with is in `api/app/core/`, so any layer may import it. It uses only the standard library, apart from the request middleware, which also uses Starlette.

- `api/app/core/log_context.py` holds the request ID (and `valid_request_id`, which says whether a value has the right shape) and `log_event`.
- `api/app/core/log_format.py` holds the two formatters, the severity table and the redaction.
- `api/app/core/log_setup.py` holds `configure`, which installs the handlers, and `reset`, which removes them.
- `api/app/core/request_log.py` holds the middleware that sets the request ID and writes the access line, and the handler that answers an unhandled exception.

Python's built-in `logging` does the work and no logging package is added. Existing `logging.getLogger(...).info("x=%s", value)` calls keep working: the formatted text becomes the record's body and its attributes are empty.

## The request ID

A request ID is one value that follows a request through the backend, so every log line the request causes can be found together. It is 32 lowercase hexadecimal characters, the width of an OpenTelemetry trace ID, and the JSON record calls it `trace_id`.

`log_context.py` keeps it in a context variable with `get_request_id`, `set_request_id` and `reset_request_id`. `set_request_id` returns a token, and `reset_request_id` takes it back, so a request cannot leave its ID behind for the next one. Outside a request the ID is `None` and the record has no `trace_id`.

## Logging an event

`log_event(logger, level, event, message, /, **attributes)` logs a named event with key/value pairs. The first four arguments are positional-only, so an attribute may be called `name` or `level` without clashing with them.

The helper passes the event name and the attributes to `logging` in one `extra` entry, under the key `log_context.RECORD_KEY`. `logging` raises when `extra` reuses a reserved record field such as `name`, so keeping everything in one entry means no attribute name can collide.

One keyword is not an attribute: `exc_info`. Pass `exc_info=True` inside an `except` block, or an exception, and the traceback is attached to the record the usual way. It replaces `log.exception`.

## The JSON record

`JsonFormatter` writes one JSON object per record. Its field names follow the OpenTelemetry log data model, so a later move to the OpenTelemetry SDK adds a handler and does not rewrite records.

| Field | Content |
|---|---|
| `timestamp` | UTC, ISO 8601, milliseconds, ending in `Z` |
| `severity_text` | The level name, for example `WARNING` |
| `severity_number` | DEBUG 5, INFO 9, WARNING 13, ERROR 17, CRITICAL 21 |
| `body` | The message, with secrets masked |
| `attributes` | The key/value pairs, with `event` first when the line records an event |
| `resource` | `service.name`, `ledger.role` (`stable` or `dev`) and `service.version` when the copy has one |
| `trace_id` | The request ID, only when one is set |

The role and version come from `api/app/core/instance.py`, the same source the rest of the backend uses. The formatter takes the service name (for example `backend`) when it is built.

An attached exception adds three attributes: `exception.type`, `exception.message` and `exception.stacktrace` (the traceback text). They are OpenTelemetry's attribute names. A value that JSON cannot encode is written as its text.

## The console line

`ConsoleFormatter` writes a readable line: time, level, logger name, the body, each attribute as `key=value`, and `request=` with the first 8 characters of the request ID when one is set. A traceback follows on the next lines.

## Redaction

Both formatters mask secrets, so the console and the file are covered and no handler can forget. This is a backstop. The main protection is that nothing logs a query string, a body or a credential in the first place.

- An attribute whose name contains `token`, `secret`, `key`, `ticket`, `authorization`, `cookie` or `password` (any case) is written as `***`. The match is on the name only, so a harmless name such as `sort_key` is masked too. That is the safe side to err on.
- The same rule applies to the keys inside a dict attribute, at any depth.
- In the body, in string attributes and in the traceback, the value after `Bearer ` and after `token=` is replaced by `***`.

A value that matches none of these is written as it is. Redaction by name and by those two shapes misses an unusual secret, so log identifiers and counts, never credentials.

## Files, level and rotation

`configure(service)` in `log_setup.py` puts two handlers on the root logger, so every logger in the process, including the libraries' own, reaches them. One writes the readable console line to standard error. The other writes JSON lines to `<service>.jsonl`, for example `backend.jsonl`. Both handlers carry a tag, so calling `configure` again replaces them rather than adding a second pair, and `reset()` removes them, closes the file and puts the root logger's level back. `configure` returns a small object with the effective level name and the file's path (`None` when there is no file), so the startup line can report both.

### Where the file lives

The file is in the `logs` folder inside the data folder's `.ledger` folder (found through `ledger_dir()`), so the setting that moves the data folder moves the logs too. `LEDGER_LOG_DIR` names another folder and wins. The file is opened on the first line written, not when `configure` runs, so a process that logs nothing leaves no file.

Which folder that is depends on how the dashboard runs:

- **From a checkout (development):** `api\.ledger\logs\` in the repo, because the data folder is `api\`.
- **Installed with `Install-Ledger.ps1` (the stable copy):** `%LOCALAPPDATA%\Ledger\data\.ledger\logs\`. The stable home is `LEDGER_STABLE_HOME` when that variable is set, else the `Ledger` folder in `LOCALAPPDATA`, and the data folder is its `data` folder. See [Install and release](../Contributing/Install-And-Release.md).
- **Either, with a variable set:** `LEDGER_DATA_DIR` replaces the data folder, so the logs sit in `<that folder>\.ledger\logs\`. `LEDGER_LOG_DIR` replaces only the log folder.

The backend writes `backend.jsonl` there and the terminal host writes `terminal-host.jsonl`. The host's raw output, `terminal-host.log`, is a different file one level up, in the `.ledger` folder itself, because a crash before the host sets up logging has no JSON log to go to (see [Setup and run](../Contributing/Setup-And-Run.md)).

### The level

`LEDGER_LOG_LEVEL` names `DEBUG`, `INFO`, `WARNING`, `ERROR` or `CRITICAL`, in any letter case. It defaults to `INFO`, which hides the successful `GET` polls the dashboard sends all the time. The console and the file share the one level, because both handlers and the root logger use it.

A value that is none of these leaves the level at `INFO` and writes one `WARNING` line saying the value was not understood. The line goes to both the console and the file.

### Rotation

Each file stops growing at 5 MB. It is then renamed to `<service>.jsonl.1`, older backups move up one number, and a new file starts. At most 5 backups are kept, so one process uses at most 6 files, 30 MB. The backend and the terminal host each have their own file, so together they stay under 60 MB.

On Windows a rename fails while another program holds the file open, for example an editor. The write error is reported on the console and the application carries on. The next start rotates normally.

### When the folder cannot be used

If the log folder cannot be created, for example because its path is a file, `configure` does not raise. It leaves the console handler only and writes one `WARNING` line to the console naming the folder and the error. The process then logs to the console as if no file had been asked for. A write that fails later is handled by the standard library, which reports it on the console and does not reach the application.

## Request ID and access lines

`RequestLogMiddleware` in `api/app/core/request_log.py` gives every HTTP request and WebSocket connection its request ID and writes one line when it ends. It is plain ASGI (the raw server interface), not Starlette's `BaseHTTPMiddleware`, because that class breaks streamed request bodies such as the file upload, and WebSockets. It wraps `send` to edit one message and never buffers a body. `create_app` in `api/app/main.py` adds it after `SecurityMiddleware`, and Starlette makes the last middleware added the outermost, so it sees every request the security checks refuse.

### The ID

A caller's `X-Request-ID` header is kept only when it is exactly 32 lowercase hexadecimal characters. Anything else is ignored and a new ID (`uuid4().hex`) is made, so a caller cannot put text into the log. The middleware sets the ID in the context variable, so every line the request causes carries it as `trace_id`, and resets the variable in a `finally`, so the ID cannot leak into the next request. Sync routes and `asyncio.to_thread` copy the context into their threads, so service and repository lines carry it too.

The ID is returned in an `X-Request-ID` response header, added by editing the `http.response.start` message. The same edit covers a WebSocket handshake refused with an HTTP response (`websocket.http.response.start`) and the WebSocket accept message. A refusal by the security checks is covered because this middleware is the outermost one.

The 500 for an unhandled exception needs extra work. Starlette's own outer error layer sends it from outside this middleware, so the `send` wrapper never sees it, and by then the middleware has reset the context variable. So the middleware also stores the ID in the ASGI scope under `request_log.REQUEST_ID_SCOPE_KEY`, and `unhandled_exception_handler` (registered for `Exception` in `create_app`) answers with the same plain-text `Internal Server Error` response Starlette would send, plus an `X-Request-ID` read from that scope key. The header therefore matches the ERROR line. Starlette still re-raises the exception to the server after the handler answers, and the handler logs nothing, so the traceback is written once (see [Startup and reload mode](#startup-and-reload-mode) for uvicorn's own copy).

### The access line

When an HTTP request ends, one line is logged with event `http.request` and the attributes `method`, `route`, `status`, `duration_ms` and `local` (whether `is_local` from `security.py` holds for the caller), plus `reason` when the security checks refused the request (see [Refusal reasons](#refusal-reasons)). The body reads like `PUT /api/files 200`.

The `route` is the matched route's path template, such as `/api/files/download/{ticket}`, never the raw path, because a path can hold a credential. Starlette's own routes do not always put `route` in the scope, so `route_label` falls back in this order:

| Case | Label |
|---|---|
| The scope holds a route with a path | That path template |
| The path is exactly `/api/mcp` and something matched | `/api/mcp` |
| Something matched and the path is outside `/api` (the built page) | `<page>` |
| Anything else, including an unknown path under `/api` | `unmatched` |

The level follows the outcome: a 5xx is ERROR, a 4xx is WARNING, any other status is INFO for a request that is not a GET or HEAD, and DEBUG for a GET or HEAD, so the dashboard's constant polling stays out of the default level. The line is written in a `finally`, so a request that fails is still logged, with the status the server sent, or 500 when none was sent.

A WebSocket logs one line when it ends, with event `websocket.end` and the attributes `route`, `close_code`, `duration_ms` and `local` (and `reason` when refused). It is INFO, or ERROR when the route raised. The close code is the first one seen: the one the route sent, or the one the client sent. A client that hangs up while the route is reading (`WebSocketDisconnect`) is not a failure. If the route raised, the code is 1011, the code a server sends for an internal error.

### Unhandled exceptions

An unhandled exception is logged at ERROR with event `request.exception`, the route, the method for HTTP, the traceback and the request ID. It is then re-raised so Starlette still answers 500. The access line of that request records status 500 at ERROR and carries no traceback, so the traceback appears on exactly one line.

### What it never reads

The middleware never reads a query string, a body or any header other than `X-Request-ID`. The WebSocket ticket in the query string therefore cannot reach a log line.

## What is always logged

Three kinds of event are logged at every level setting, because each one is a failure or a refusal that someone will want to look up later. Each line carries the request ID, so the line can be found from the `X-Request-ID` the caller received.

### Failures

- An unhandled exception is logged at ERROR with its traceback (see [Unhandled exceptions](#unhandled-exceptions)).
- A service error that becomes a 5xx response is logged at ERROR by the handler in `api/app/routers/errors.py`, with event `request.service_error`. These are `OperationFailed` (500), `Unavailable` (503) and `StorageFull` (507). The attributes are `status`, `error_type` and `error_message`.
- The message is the one the client already receives in the response body (`{"detail": ...}`). Nothing else about the error is added, and no traceback, because a service error is an expected failure and not a bug.
- A service error that becomes a 4xx (`InvalidInput`, `Conflict`, `Forbidden`, `NotFound`) adds no ERROR line. Its access line is a WARNING and says enough.

### Refusal reasons

When the security checks in `api/app/core/security.py` refuse a request or a WebSocket, they leave a short code in the ASGI scope, under `log_context.REFUSAL_SCOPE_KEY`. They do not change the response body or status. `request_log.py` copies the code onto the access line (or the WebSocket end line) as the attribute `reason`. A request that is served has no `reason`. The code names the check that failed and never the credential that was presented.

| `reason` | The check that refused |
|---|---|
| `no_token` | A non-local request with no valid access token. A missing and a wrong token look the same. |
| `bad_host` | A local request whose `Host` is not a loopback name. |
| `missing_csrf_header` | A request that is not a `GET` or `HEAD` and has no `X-Requested-With: ledger` header. |
| `mcp_origin` | A request to `/api/mcp` that carries an `Origin` header, which is what a browser sends. |
| `mcp_not_json` | A `POST` to `/api/mcp` whose content type is not JSON. |
| `mcp_key_invalid` | A non-local request to `/api/mcp` with no valid MCP key, or while Remote mode is off. |
| `websocket_refused` | Any WebSocket the gate closes with code 1008: a path other than the terminal socket, a local connection with a bad `Host`, or a non-local one while Remote mode is off. |

### Never logged

Whatever the level, these never reach a log line:

- a query string or the raw path (the route template is logged instead)
- a request or response body
- a cookie or an `Authorization` value
- the access token, an MCP key, a file-download ticket or a terminal ticket

The two layers that enforce this are the middleware, which never reads these values, and the formatters, which mask a secret by attribute name and by the `Bearer` and `token=` shapes (see [Redaction](#redaction)).

## Events

An event is one log line that records one operation, such as a file being stored. It has a name and its details as key/value attributes, so a search of `backend.jsonl` for the name finds every occurrence, and no one has to match free-form text. The requirements are in the `backend-log-events` capability under `openspec/`. This section is the convention that code follows.

### Naming

An event name is `<area>.<action>`, for example `file_drop.upload` or `device_pairing.approve`. Where the outcome can vary, the event carries a `result` attribute, for example `ok` or `disk_full`. An old message such as `file_drop op=upload name=a.txt` therefore becomes the event `file_drop.upload` with the attributes `name` and `result`.

Every module logs on `logging.getLogger(__name__)`, so the logger name is the module's own dotted name, such as `app.services.file_service`. There is no `ledger` prefix: the handlers sit on the root logger, so a prefix decides nothing, and the module name already says where a line came from.

A change of state is logged once, at INFO, after it has succeeded, so a refused or failed attempt never leaves a success line. It is logged in the service (or in the repository or infra module that owns the failure), because routers stay HTTP-only. An expected refusal or skipped data is a WARNING with `result` naming the reason. An unexpected failure is an ERROR with `exc_info=True`, so the traceback is attached. A route or service that only reads logs no event; the access line is its record.

### Attributes

An attribute holds an identifier, a count, a size, a duration, the name of a changed setting or an error type. For a failure the event carries `error_type` and, for an `OSError`, `errno`. Three rules apply to attribute names, all from the formatter:

- A name containing `token`, `secret`, `key`, `ticket`, `authorization`, `cookie` or `password` is masked as `***` (see [Redaction](#redaction)), so an attribute called `key_id` would be hidden. Use `id`, or `client` for the caller.
- `event` and `exc_info` are reserved. `log_event` takes `exc_info` as the traceback and the formatter writes `event` itself, so no attribute may use either name.
- A duration is `duration_ms`, as on the access line, and the outcome of an operation is `result`. `reason` stays what the access line uses for a refused request.

### What no event may contain

No event contains a transcript's text, a file's contents, a tool's input, an access token, an MCP key value, a download or terminal ticket, the device pairing code or a sign-in code. A path under a user's folders is reduced to its last name segment with `Path(p).name`. The one exception is a failure that cannot be diagnosed without the full path, such as a failed worktree add.

The message text of an exception is not an attribute either, because it can carry a user's path. The event carries `error_type` instead. Three events are the documented exceptions and stay as they are:

- `request.service_error` carries `error_message`, which is the text the client already receives in the response.
- `log.file_unavailable` carries the log folder's path and the error text, because a log folder that cannot be created cannot be diagnosed without them.
- `terminal_host.start_timeout` carries `log_tail`, the tail of the host's own output file, because a host that crashed before it set up logging can only be diagnosed from what it printed. It is host output, not an exception's message, and no other event carries it.

### How to add an event

1. In the module, name the logger with `log = logging.getLogger(__name__)` and import `log_event` from `app.core.log_context`. Every layer may import `app.core`, except that `routers` do not log beyond `errors.py`.
2. Call `log_event(log, logging.INFO, "area.action", "A short message", name=..., result="ok")` after the change succeeded. Do not call `log.info` and its siblings directly.
3. Test it with the `logged` fixture and the `events` function in `api/tests/log_events.py`. `logged` is a handler on the root logger that formats each record with `JsonFormatter` while it is emitted and keeps the parsed line, for loggers named `app.*` only. It cannot be `caplog`, because `trace_id` is read from a context variable at format time and the record does not store it. `events(logged)` returns `(event, severity, attributes)` tuples, so a test asserts `("file_drop.upload", "INFO", {"name": "a.txt", "size": 19, "result": "ok"})` without depending on wording. `named(logged, event)` returns the whole parsed lines, for a test that needs the body, the `trace_id` or the exception. A test that a secret never appears searches `json.dumps(logged)`, which covers the body, the attributes and the exception.
4. Add the event to the [Catalog](#catalog).

### The convention test

`api/tests/test_logging_conventions.py` parses every module under `api/app/` and fails when `logging.getLogger` is given a string literal, or when `.debug`, `.info`, `.warning`, `.error`, `.exception`, `.critical` or `.log` is called on `logging` or on a name bound from `getLogger(...)`. A `getLogger()` with no argument is the root logger and is allowed.

The guard has no pending list and no per-module skip, so every module under `api/app/` follows the convention, including one added later. The single exemption is `api/app/core/log_context.py`, which defines `log_event` and calls `logger.log`. A new module that names its logger with a string or calls `log.info` directly fails the test until it uses `logging.getLogger(__name__)` and `log_event`.

### Catalog

The events of each area, with the old message each one replaces, are listed here by area, and the areas cover every backend module that logs. The events of the logging core (`app.start`, `http.request`, `websocket.end`, `request.exception`, `request.service_error`, `terminal_host.control`, `log.file_unavailable` and `log.level_invalid`) are described where this page covers them. A new event is added to the area it belongs to, as [How to add an event](#how-to-add-an-event) says.

#### Files

The drop folder logs from `api/app/services/file_service.py`. No event carries file contents, the download ticket or the link; the file name is the only identifier. Listing files logs nothing of its own. The upload, download and delete events replace the old `file_drop op=...` messages; `file_drop.link_issued` and `file_drop.ticket_refused` are new.

| Event | Level | Attributes | When |
|---|---|---|---|
| `file_drop.upload` | INFO | `name`, `size`, `result` `ok` | Once, after the file is stored. `name` is the name it was stored under. |
| `file_drop.upload` | WARNING | `name`, `result` `disk_full`, `error_type` | The disk is full. The caller still gets 507. |
| `file_drop.download` | INFO | `name`, `result` `ok` | The file was found and is being served, by name or by a ticket. |
| `file_drop.delete` | INFO | `name`, `result` `ok` | After the file is removed. |
| `file_drop.link_issued` | INFO | `name` | After a single-use link is issued. The link and ticket are not logged. |
| `file_drop.ticket_refused` | WARNING | `result` `refused` | A link's ticket was expired, already used or never issued. The ticket store does not tell these apart, so there is one `result`. The caller still gets 403. |

#### Devices

Device pairing logs from `api/app/services/device_service.py`, and the paired-device file logs from `api/app/repositories/device_store.py`. The short pairing code is never logged. It is the code a person compares across the phone and the PC to confirm the right device is being paired, so a line that held it would let anyone with the log read that check. A pairing request is named by its own ID, `pairing_id`, and a paired device by `device_id`; neither is the HTTP request's `trace_id`. The proof events carry no device ID or nonce, because every proof failure reads the same to the caller. The events replace the old `device_pairing op=...`, `devices_unreadable` and `devices_entry_skipped` messages.

| Event | Level | Attributes | When |
|---|---|---|---|
| `device_pairing.request` | INFO | `pairing_id` | After a device's pairing request is created. |
| `device_pairing.approve` | INFO | `pairing_id`, `device_id` | After the PC approves and the device is stored. |
| `device_pairing.reject` | INFO | `pairing_id` | After the PC rejects a request. |
| `device_pairing.revoke` | INFO | `device_id` | After a device is removed and its credentials dropped. |
| `device_pairing.proof_refused` | WARNING | `result` `refused` | A device's proof failed: unknown device, expired or reused nonce, or a bad signature. The caller still gets 403. |
| `device_store.unreadable` | WARNING | `name`, `error_type` | The device file exists but cannot be read or parsed, so no devices are loaded. `name` is the file's last name segment. |
| `device_store.entry_skipped` | WARNING | `name` | One stored entry has the wrong shape and is left out. |

A decision on an unknown, expired or already decided request, and a revoke of an unknown device, log no success event. A valid proof logs nothing of its own.

#### MCP

MCP keys log from `api/app/services/mcp_key_service.py` and the key file from `api/app/repositories/mcp_key_store.py`. Tool calls log from `api/app/mcp/tools.py`, where one wrapper covers every tool (see [MCP server: logging](MCP-Server.md#logging)). A key is named by its ID in the attribute `id`, never `key_id`, because the formatter masks any attribute whose name contains `key`. The key value shown once at creation and its stored hash are never logged. In `mcp.tool_call` the attribute `client` is the key's ID, or `local` for a caller on this machine, and the line carries no argument, no result and no error message. It does carry the request's `trace_id`, which equals the `X-Request-ID` the caller received. The events replace the old `mcp_key op=...`, `mcp_keys_unreadable` and `mcp_keys_entry_skipped` messages; `mcp.tool_call` is new.

| Event | Level | Attributes | When |
|---|---|---|---|
| `mcp_key.create` | INFO | `id` | After a key is created and stored. |
| `mcp_key.revoke` | INFO | `id` | After a key is removed. |
| `mcp_key.unreadable` | WARNING | `name`, `error_type` | The key file exists but cannot be read or parsed, so no keys are loaded. `name` is the file's last name segment. |
| `mcp_key.entry_skipped` | WARNING | `name` | One stored entry has the wrong shape and is left out. |
| `mcp.tool_call` | INFO | `tool`, `client`, `duration_ms`, `result` `ok` | Once after a tool returns. `tool` is the tool's name. |
| `mcp.tool_call` | WARNING | `tool`, `client`, `duration_ms`, `result` `error`, `error_type` | A tool raised, either deliberately (`ToolError`, such as a bad `limit` or an unknown session) or by crashing. The client still gets its error. |

A create refused for its name, a revoke of an unknown ID and the `resolve` that checks a presented key on each request log no key event. A call refused before it reaches a tool has no `mcp.tool_call` line; its access line carries the refusal `reason`.

#### Settings and widget

Saving settings logs from `api/app/services/settings_service.py`, reading the settings file logs from `api/app/repositories/settings_store.py`, and opening the widget's workouts folder logs from `api/app/services/widget_service.py`. A setting is named by the name it is stored under in `settings.json` (`worktree_folders`, `scratch_folders`, `widget_max_projects`, `widget_afk_minutes`, `widget_break_minutes`, `remote_mode_hours` or `terminal_max_sessions`). No event carries a setting's value, because a worktree folder can be a path in the user's own folders. A skipped stored value is reported by setting and reason only, so neither the bad value nor the folder entry reaches the log. The events replace the old `settings_unreadable`, `settings_save_refused`, `workouts_open_failed` and five separate `settings_*_skipped` messages (one for the folder list and one for each number); `settings.save` is new.

| Event | Level | Attributes | When |
|---|---|---|---|
| `settings.save` | INFO | `changed` (a list of setting names) | Once, after every setting sent in the request was saved. `changed` holds the names of the settings in that request, and an empty folder list counts as sent. A refused or invalid save logs none. |
| `settings.save_refused` | WARNING | `error_type` | The settings file exists but cannot be read, so nothing was saved. The caller still gets 500 and its message, which names the file. |
| `settings.unreadable` | WARNING | `name`, `error_type` | The settings file exists but cannot be read or is not a JSON object, so every setting reads as its default. `name` is the file's last name segment. |
| `settings.value_skipped` | WARNING | `setting`, `result` `invalid` | A stored number fails its check, so the setting reads as its default. |
| `settings.value_skipped` | WARNING | `setting` `worktree_folders`, `result` `invalid_folder` | A stored folder entry is not a usable folder and is left out. One line per skipped entry. |
| `widget.workouts_open_failed` | WARNING | `name`, `error_type` | The workouts folder could not be created or opened. `name` is the folder's last name segment. The caller still gets 500 and a message with the full path to open by hand. |

A load of settings is cached until the file changes, so a skipped value or an unreadable file is logged when the file is next read and not on every request. Reading settings logs nothing else.

#### Live prompts and auto-approve

An answer logs from `api/app/services/decision_service.py`, an automatic approval from `api/app/domain/pending_decisions.py`, and an auto-approve switch from `api/app/services/auto_approve_service.py`. A session is named by its ID in the attribute `session`, a prompt by its own ID in `prompt` and a tool by its name in `tool`. The decision kind is the only part of an answer that is logged: the typed deny reason, the answers to a question and the prompt's `tool_input` can hold anything the user or the tool wrote, so no event carries them. The `prompt.auto_approved` event replaces the old `auto_approved session_id=... tool_name=...` message; `prompt.answer` and `auto_approve.set` are new.

| Event | Level | Attributes | When |
|---|---|---|---|
| `prompt.answer` | INFO | `session`, `prompt`, `decision` (`allow`, `deny` or `answer`) | Once, after the answer was accepted and handed to the waiting hook. |
| `prompt.auto_approved` | INFO | `session`, `tool` | Once per prompt that auto-approve answered `allow`, whether it was waiting when the switch went on or registered while it was on. |
| `auto_approve.set` | INFO | `session`, `enabled` | After the switch for a live session was made, by the PC or a paired device. It is logged before the prompts already waiting are approved, so their `prompt.auto_approved` lines follow it. |

An answer for a prompt that is gone or does not fit the prompt, an answer from another device while Remote mode is off, and a switch for a session that is not live or from a device that is refused log no event of their own; the refusal is the response's status and the access line.

#### Remote mode

Switching Remote mode and issuing its sign-in code log from `api/app/services/remote_service.py`, so those lines carry the request's `trace_id`. The gateway's lifecycle logs from `api/app/infra/remote_gateway.py` and the Docker calls from `api/app/infra/remote_system.py`; both run on a background thread, so their lines have no `trace_id`. No event carries the [access token](../Glossary.md#access-token), the sign-in link, a QR image or an address: the sign-in event holds only a count. A failure names the step the lifecycle was in (`docker`, `frontend` or `gateway`) and the exception's type, and its traceback is attached, but the exception's message is not an attribute. The events replace the old `remote mode failed unexpectedly`, `docker compose down for the gateway did not succeed` and `could not record the legacy gateway cleanup` messages; the last one no longer carries the marker's full path in `extra`. `remote.enable`, `remote.disable` and `remote.sign_in_code_issued` are new.

| Event | Level | Attributes | When |
|---|---|---|---|
| `remote.enable` | INFO | none | After a request to switch Remote mode on was handled. The gateway starts in the background and a start that is already under way is a no-op, so this records the request and not that the gateway is ready. |
| `remote.disable` | INFO | none | After a request to switch Remote mode off was handled. The expiry timer and a failed start also close the gateway but are not requests, so they log no `remote.disable`. |
| `remote.sign_in_code_issued` | INFO | `addresses` (a count) | After the sign-in QR codes were built, one per address offered. |
| `remote.failed` | ERROR | `step`, `error_type`, plus the exception | A step of the start raised an exception nobody planned for. The state becomes `failed`. An expected failure (Docker not installed, a step that timed out, a gateway that did not start) logs no event of its own: its reason is the `failed` state's `reason`. |
| `remote.compose_down_failed` | WARNING | none | `docker compose down` for the gateway did not succeed when the gateway was closed. The gateway only learns that it failed, not the exit code or Docker's output, so neither is logged. |
| `remote.legacy_cleanup_unrecorded` | WARNING | `name`, plus the exception | The marker file that records the one-time clean-up of the old `gateway` compose project could not be written, so the clean-up is tried again next time. `name` is the marker's file name. |

A switch while Remote mode is unavailable (503), from another device (403), or a sign-in code that is refused (409, or the QR package missing) logs no Remote mode event of its own.

#### Sessions, projects and snapshot

Deleting a session and opening its repo window log from `api/app/services/session_service.py`, deleting a project from `api/app/services/project_service.py`, and the snapshot rescan from `api/app/refresh.py` (the manual route reaches it through `api/app/services/snapshot_service.py`). A session is named by its ID in `session`. A project is named only by the last segment of its folder, in `name`, because the full path holds the user's own folders. The background rescan runs on a worker thread, so its lines have no `trace_id`. The events replace the old `background refresh failed`, `context breakdown failed session_id=...` and `repo_cli ...` messages; the other events are new.

| Event | Level | Attributes | When |
|---|---|---|---|
| `session.delete` | INFO | `session`, `result` `ok` | Once, after the session's transcript was deleted. |
| `session.open_repo` | INFO | `session`, `result` `ok` | After the script that opens the repo window was run for a live session. The folder is not logged. |
| `session.focus_terminal` | INFO | `session`, `result` `ok`, `no_link`, `process_gone` or `no_window` | Once per request that reached the lookup: after the window was brought to the front, or after the refusal. The folder is not logged. |
| `project.delete` | INFO | `folders` (a count), `name`, `result` `ok` | Once, after the project's entry and its transcript folders were removed. `folders` is how many transcript folders went. |
| `snapshot.rescan` | INFO | `trigger` (`startup`, `timer` or `manual`), `duration_ms` | Once per completed rescan. `startup` is the scan when the backend starts, `timer` the one every ten minutes, `manual` the one from `POST /api/refresh`. The duration leaves out the wait for the rescan lock. |
| `snapshot.refresh_failed` | ERROR | `error_type`, plus the exception | A timed rescan raised. The traceback is attached and the timer carries on with the next tick. A failed manual rescan is a 5xx and is recorded by the generic `request.service_error` or `request.exception` line. |
| `context.breakdown_failed` | WARNING | `session`, `error_type`, plus the exception | A session's context breakdown could not be built from its transcript, so the session detail is shown without it. The text of the transcript is not logged. |
| `repo_cli.unreadable_output` | WARNING | `command`, `name` | `gh` printed something that is not a list of issues or pull requests, so the counts show `--`. |
| `repo_cli.failed` | WARNING | `command`, `name`, `error_type` | `git` or `gh` could not be run (not installed) or timed out. |
| `repo_cli.nonzero_exit` | WARNING | `command`, `name`, `code` | `git` or `gh` exited with an error, for example `gh` signed out. The command's own error text is not logged. |

In the `repo_cli` events `command` is the command's first three words, such as `gh issue list`, and `name` is the project folder's last name segment. `git -C <folder>` carries the folder in its second word, so that word is cut to its last name segment too: the command reads `git -C app` and never holds the full path. Deleting an unknown or live session or an unknown project, and a failed transcript delete, log no event of their own; the refusal is the response's status and the access line.

#### Terminals

Starting and ending a session log from `api/app/services/terminal_service.py`, creating a worktree from `api/app/services/terminal_target_service.py`, a failed `git worktree add` from `api/app/infra/git_worktree.py`, and a browser that closed before the relay did and a refused frame from `api/app/routers/terminal_relay.py`, the host's start timeout and log rotation from `api/app/infra/terminal_host_client.py`, and the uncommitted-changes count from `api/app/infra/git_diff.py`. These go to `backend.jsonl`. The host is a separate process, so its events go to `terminal-host.jsonl` (see [Terminal host](#terminal-host)). A session is named by its ID in `session`, a target by its ID in `target`, and `caller` is `local` or the paired device's ID. No event carries terminal output or typed input, a ticket, or the text of an exception. The events replace the old `terminal op=...` and `git_worktree add failed` messages. The host's five events keep the names their old messages had.

| Event | Level | Attributes | When |
|---|---|---|---|
| `terminal.start` | INFO | `session`, `target`, `mode` (`new` or `resume`; the browser's continue is resolved to a session ID first), `caller` | Once, after the host started the session. A refused start (unknown target, session limit, host unreachable) logs none. |
| `terminal.end` | INFO | `session`, `caller` | Once, after the host ended the session. |
| `terminal.create_worktree` | INFO | `name`, `branch` | After the worktree was added. `name` is the repository folder's last name segment, not its path. A refused or failed add logs none. |
| `terminal.live_lookup_failed` | WARNING | `result` `host_unreachable`, `error_type` | The live list asked the host for its sessions and could not reach it, so the list shows no terminal buttons. The caller still gets the list. |
| `terminal.relay_closed` | INFO | `result` `already_closed`, `error_type` | A send or close on the browser's WebSocket failed because the browser had already gone. It is expected, so it is not a warning, and one relay can log it up to three times. |
| `terminal.frame_refused` | INFO | none | A frame from the browser was refused, for example a paired device switching to the mode that asks nothing. The frame is not logged. |
| `terminal_host.start_timeout` | ERROR | `log_file`, `log_tail` | The host did not start in time. `log_tail` is the last 4 KiB of the host's own output file (`terminal-host.log`), so a crash while importing leaves its traceback in `backend.jsonl`. It is the only event that carries host output. |
| `terminal_host.log_not_rotated` | WARNING | `log_file`, `error_type` | The host's output file was over its size limit and could not be renamed, usually because a running host holds it open. The start carries on. |
| `git_diff.timeout` | WARNING | `name`, `timeout_seconds` | `git diff HEAD --shortstat` took too long, so the target shows no changed-file counts. `name` is the folder's last name segment. |
| `git_diff.git_failed` | WARNING | `name`, `error_type` | `git` could not be run. |
| `git_worktree.add_failed` | WARNING | `code` (git's exit code), `path` | `git worktree add` exited with an error. `path` is the full path of the worktree, the one place an event holds a full path, because the failure cannot be diagnosed without it. Git's own error text is not logged; the caller gets it in the response. |
| `terminal_host.idle_exit` | INFO | none | In `terminal-host.jsonl`. The host had no sessions for its idle time and stops. |
| `terminal_host.shutdown_requested` | INFO | none | In `terminal-host.jsonl`. The host received the `shutdown` control message, which `Stop-Ledger.ps1` sends. |
| `terminal.session_started` | INFO | `session`, `claude_session`, `mode`, `result` `ok`, `duration_ms` | In `terminal-host.jsonl`. The host started a session. |
| `terminal.session_ended` | INFO | `session`, `claude_session`, `result` (the final status), `duration_ms` | In `terminal-host.jsonl`. A session was ended. |
| `terminal.start_refused` | INFO | `result` `limit`, `running`, `limit` | In `terminal-host.jsonl`. A start was refused because the limit of running sessions was reached. |
| `terminal.cleared` | INFO | `session`, `claude_session` | In `terminal-host.jsonl`. The conversation was cleared with `/clear` and the session now has a new Claude session ID. |
| `terminal.input` | INFO or WARNING | `op` (`send` or `set_mode`), `session`, `claude_session`, `result` (`ok` or `failed`), `duration_ms` | In `terminal-host.jsonl`. The host passed a message or a permission-mode switch to Claude. A failed one is a WARNING. What was typed is not logged. |
| `terminal.decision` | INFO or WARNING | `session`, `claude_session`, `tool`, `result`, `duration_ms` | In `terminal-host.jsonl`. A permission question was decided. `result` is `allow`, `deny`, `answer` or `withdrawn`, or `no_backend` or `backend_error` (a WARNING) when the question never reached the user. The tool's name is logged, never its input or the answer. |
| `terminal.decision_post_failed` | WARNING | `session`, `error_type` | In `terminal-host.jsonl`. Asking the backend for a permission decision failed. |
| `terminal.spawn_failed` | WARNING | `session`, `error_type` | In `terminal-host.jsonl`. Claude could not be started. The error's text is not logged. |
| `terminal.server_info_failed` | WARNING | `session`, `error_type` | In `terminal-host.jsonl`. The session's server information could not be read. The session still starts. |
| `terminal.process_error` | WARNING | `session`, `claude_session`, `exit_code` | In `terminal-host.jsonl`. Claude's process ended with an error. |
| `terminal.end_step_failed` | WARNING | `session`, `step`, `error_type` | In `terminal-host.jsonl`. A step of ending a session (the SDK client's interrupt or disconnect, which only End session runs) failed or timed out. |
| `terminal.exit_timeout` | WARNING | `session`, `action` `kill_tree` | In `terminal-host.jsonl`. After End session, Claude did not stop within the grace time after those two steps, so its process tree is killed. |
| `terminal.kill_failed` | WARNING | `session`, `pid`, `error_type` | In `terminal-host.jsonl`. Killing the process tree failed. The end carries on. |
| `terminal.tree_kill_failed` | WARNING | `pid`, `exit_code` | In `terminal-host.jsonl`. `taskkill` exited with an error. |
| `terminal.registry_cleanup` | INFO or WARNING | `session`, `result` (`removed`, `other_pid`, `pid_alive`, `unreadable` or `remove_failed`), and `error_type` for the last two | In `terminal-host.jsonl`. The host checked the registry file Claude leaves for the session. The two failures are WARNINGs. |

The host's old messages for a failed input, a Claude that did not exit in time, a failed kill and the registry failures were all INFO. They are WARNING now because each one records something that went wrong, and `terminal.relay_closed` stays INFO because the browser leaving first is normal. The host runs Claude through the Agent SDK, so there is no terminal to write to or resize and the earlier `terminal.write_failed` and `terminal.resize_failed` events are gone. The host's `terminal_host.control` line is described under [Terminal host](#terminal-host) and is unchanged.

## Startup and reload mode

Logging is set up in the app's startup hook, `lifespan` in `api/app/main.py`, whose first statement is `configure("backend")`. It is not set up at import time, and not in `cli.main`. This matters because of reload mode: with `python -m app --reload`, uvicorn runs a supervisor process that watches the files, and the server itself runs in a child process that imports `app.main:app` and never executes `cli.main`. The startup hook is the one place that runs in whichever process serves requests, so each server process installs one pair of handlers and the supervisor installs none. A restart after a code change is a new child, which installs its own pair and writes its own lines. No line is written twice.

### Uvicorn's own logging

`cli.py` passes `log_config=None` to both `uvicorn.run` calls. Uvicorn then installs no handlers of its own, so its lines reach the handlers `configure` added and use the same formats. The cost is that the two uvicorn lines written before the startup hook ("Started server process" and "Waiting for application startup") are not in the log. The `app.start` line records the same facts. The reload supervisor runs before any handler exists, so its few lines, such as "StatReload detected changes", go to standard error as plain text and not to the file.

Uvicorn also logs "Exception in ASGI application" with a traceback when a route raises. The request middleware has already logged that exception with its request ID, so keeping uvicorn's copy would write the traceback twice. `log_setup.DropUvicornDuplicate` is a filter that drops a record from the `uvicorn.error` logger whose message starts with that text (uvicorn 0.56 adds a newline, so the filter matches the start only). Every other uvicorn record passes. `configure` puts the filter on both of its handlers, so it exists in the reload child too, and `reset()` removes it with the handlers. If a later uvicorn version words the message differently, the only effect is a duplicate line.

The MCP library also configures logging when its server object is built: it calls `logging.basicConfig`, which adds a second console handler to the root logger and would print every line twice. `build_server` in `api/app/mcp/server.py` removes that handler, and restores the root level, straight after building the server.

### The `app.start` line

After `configure`, `lifespan` logs one INFO line with event `app.start` and the body `Backend started`. Its attributes are:

| Attribute | Content |
|---|---|
| `pid` | The process ID of the process that serves requests, which is the reload child in reload mode |
| `role` | `stable` or `dev`, from `api/app/core/instance.py` |
| `version` | The copy's version, only when it has one |
| `level` | The effective level name `configure` returned, for example `INFO` |
| `log_file` | The path of `backend.jsonl`, or `null` when the file could not be used |

A reload restart writes a new `app.start` line from the new child, with a new `pid`. So the file holds one `app.start` line per server start.

### Checked

`api/tests/test_main.py` starts the real app's lifespan against a temporary log folder and finds one `app.start` line, and a second start in the same process leaves one pair of handlers and one more line. `api/tests/test_cli.py` checks that `cli.main(["--reload"])` installs no handlers.

A run of `python -m app --reload` against a temporary `LEDGER_LOG_DIR` and `LEDGER_DATA_DIR` showed one `app.start` line in the file and one on the console, written by the child process and not by the supervisor. The restart after a code change was not observed: uvicorn restarts on Windows by sending a Ctrl+C event to a console, which a headless session cannot deliver (plain `uvicorn --reload` on a trivial app did not restart there either). To check a restart by hand, run `python -m app --reload` from a terminal with `LEDGER_LOG_DIR` and `LEDGER_DATA_DIR` pointing at temporary folders, save a `.py` file under `api/`, and count the `app.start` lines in `backend.jsonl`: there should be one more per restart.

## Terminal host

The terminal session host is a separate, detached process (see [Setup and run](../Contributing/Setup-And-Run.md#the-terminal-session-host)) whose standard output and error go nowhere, so before this change anything it logged was lost. `python -m app.terminal_host` now calls `configure("terminal-host")` in its `main()`, in place of `logging.basicConfig`. It gets the same console handler, JSON format, level setting and rotation as the backend, and writes `terminal-host.jsonl` in the same folder as `backend.jsonl` (`LEDGER_LOG_DIR`, else `logs` in the `.ledger` folder). The two processes never share a file, because rotating a file that two processes hold open fails on Windows. The call is in `main()` and not at import, and `main()` itself runs only when the module is started as a program, so a test can import it and call it.

### The request ID in the control message

When a request makes the backend ask the host to do something, `TerminalHostClient._control` adds a `trace_id` field to the JSON control message, holding the current request ID. It adds the field only when a request ID is set, so a call made outside a request (for example from the background refresh loop) sends none. The host reads the field in its control handler and sets it as the current request ID for that one operation, then resets it in a `finally`, so the next message on the same connection does not inherit it. Every host line written during the operation carries it as `trace_id`, and it equals the backend's `trace_id` for the request, so one search finds both processes' lines.

The host trusts the value only in the shape the request middleware accepts: exactly 32 lowercase hexadecimal characters, checked by `log_context.valid_request_id`, which the middleware uses too. Anything else (wrong length, upper case, not a string) is ignored, the operation still runs, and its lines have no `trace_id`. A message with no `trace_id` key, which is what an old backend sends, works the same way. The field is additive, so `HOST_PROTOCOL` did not change: an old host ignores the extra key. The attach WebSocket carries no ID in this change.

### The control line

For a `start` or `end` operation the host logs one INFO line with event `terminal_host.control` and the single attribute `op` (`start` or `end`). It never logs the command, the folder, the environment or a ticket. `list` is polled and `shutdown` already has its own line, so neither adds one. The host's other events (`terminal_host.idle_exit`, `terminal_host.shutdown_requested`, `terminal.write_failed`, `terminal.resize_failed` and `terminal.exit_timeout`) are listed in the [Terminals catalog](#terminals); each carries the session ID where there is one and no terminal output or input. When Claude crashes, the host records the running tool's `crash_tool` summary (a Bash command, cut) on the session and sends it to viewers, but it never logs it; the `terminal.process_error` line carries only the exit code.

### Checked

`api/tests/test_terminal_host_main.py` calls the host's `main()` with its server stubbed and finds the line in `terminal-host.jsonl` and no `backend.jsonl`. `api/tests/test_terminal_host_server.py` runs a real in-process host on a fake terminal: a `start` sent inside a request ID gives a host line with that `trace_id`, a request sent with none gives lines without one, an old-style message with no `trace_id` key works, a malformed value is ignored, and the ID does not stay bound on a connection after its operation. No real host or `claude` was started.
