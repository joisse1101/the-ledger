# Backend: logging

This page explains how the backend writes its log lines: the shape of one record, how a caller logs an event with key/value pairs, and which values are masked before anything is written. Terms such as "request ID" are explained where they first appear.

> Requirements live in `openspec/specs/backend-logging/spec.md`. This page describes how the code meets them, not what it must do. The change that adds logging builds this page up section by section; the parts below cover the record, its redaction, the files, level and rotation, the request ID and access lines, what is always logged, startup and reload mode, and the terminal host.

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

For a `start` or `end` operation the host logs one INFO line with event `terminal_host.control` and the single attribute `op` (`start` or `end`). It never logs the command, the folder, the environment or a ticket. `list` is polled and `shutdown` already has its own line, so neither adds one.

### Checked

`api/tests/test_terminal_host_main.py` calls the host's `main()` with its server stubbed and finds the line in `terminal-host.jsonl` and no `backend.jsonl`. `api/tests/test_terminal_host_server.py` runs a real in-process host on a fake terminal: a `start` sent inside a request ID gives a host line with that `trace_id`, a request sent with none gives lines without one, an old-style message with no `trace_id` key works, a malformed value is ignored, and the ID does not stay bound on a connection after its operation. No real host or `claude` was started.
