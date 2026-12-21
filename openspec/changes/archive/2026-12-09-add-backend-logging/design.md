# Design

## Context

See proposal.md for why. The backend is layered: `routers -> services -> repositories/domain -> core`, and
`api/tests/test_layers.py` fails the build when an import points upward. `core` imports nothing else from `app`.
Services, repositories, domain and infra must stay free of FastAPI and Starlette code. So everything the whole
backend needs to log with (the setup, the formatter, the request ID, the helper that logs an event) lives in `core`
and uses only the standard library, while the one piece that needs ASGI (the request middleware) is also in `core`,
beside `SecurityMiddleware`.

Existing call sites use plain `logging.getLogger(...)` with three naming styles (`"ledger"`, `"ledger.remote"` and
`__name__`) and free-form messages like `file_drop op=upload name=%s`. This change must leave them working
untouched, because change 2 migrates them.

Three facts shape the approach. Uvicorn is started from `cli.py` with `access_log=False`, and in `--reload` mode the
server runs in a child process that never executes `cli.main()`. The terminal host is a separate, detached process
whose stdout and stderr go to `DEVNULL`. Tests set one environment variable per state file in autouse fixtures in
`api/tests/conftest.py`.

## Goals / Non-Goals

**Goals:**
- One pipeline for every log line in both backend processes, with the request ID on each line a request causes.
- No new dependency, and no change to existing call sites.
- A record shape that maps one-to-one onto the OpenTelemetry log data model, so adopting the SDK later means adding a
  handler, not rewriting records.

**Non-Goals:**
- The OpenTelemetry SDK, an exporter, spans or metrics.
- A dashboard log viewer, or showing the request ID in the UI.
- Renaming loggers or converting existing messages to events (change 2).

## Decisions

### Python's built-in `logging`, shaped like the OpenTelemetry model

The JSON record uses OpenTelemetry field names (`severity_number`, `body`, `attributes`, `resource`, `trace_id`) and
its severity numbers (DEBUG 5, INFO 9, WARN 13, ERROR 17, CRITICAL 21). The exception fields use OpenTelemetry's
attribute names (`exception.type`, `exception.message`, `exception.stacktrace`). The alternative, the real SDK, was
rejected in the exploration: Python's logs support is still marked experimental, and export needs a collector this
local app does not have.

### Modules, all in `api/app/core/`

The names are indicative; the tasks fix them. None may be called `logging.py`, which would shadow the standard
library.

- `log_context.py`: a context variable holding the current request ID, and `log_event(logger, level, event,
  message, /, **attributes)`. The first four arguments are positional-only so an attribute can be called `name` or
  `level` without clashing. The helper passes the attributes in one `extra` entry, because `logging` raises when
  `extra` reuses a reserved record field such as `name`. One keyword, `exc_info`, is not an attribute: it is passed
  to `logging` so a caller can attach the current exception (the replacement for `log.exception`).
- `log_format.py`: the JSON formatter, the console formatter, the severity table and the redaction.
- `log_setup.py`: `configure(service)`, which reads the level and folder, builds both handlers and replaces any
  handler it added earlier.
- `request_log.py`: the ASGI middleware.

Line bodies from old-style calls (`log.info("file_drop op=upload name=%s", ...)`) become `body` with empty
`attributes`, so they keep working.

### Handlers go on the root logger

All existing loggers (`ledger`, `ledger.remote`, `app.infra.git_worktree` and the rest) propagate to the root, so
one pair of handlers on the root catches them all, plus uvicorn, `websockets` and `mcp`. Attaching to `ledger` only
would miss the `__name__` loggers, which start with `app.`. Every handler the setup adds is tagged, so calling
`configure` twice replaces rather than duplicates.

### Setup runs in the app's startup hook, and uvicorn's own logging is turned off

`configure("backend")` is the first statement of `lifespan` in `main.py`. `lifespan` runs once in whichever process
serves requests, including the reload child, and it is not import time, which the Python rule forbids. Uvicorn is
started with `log_config=None`, so it neither installs a second set of handlers nor stops its loggers propagating
to the root; its startup and error lines then use our formatter. The cost is that the two uvicorn lines written
before the startup hook ("Started server process", "Waiting for application startup") are lost, which is
acceptable because `app.start` records the same facts.

The alternative, handing uvicorn a `dictConfig` dictionary through `log_config`, works in both processes but also
runs in the reload supervisor, which would open the same log file as the child. Rotation on Windows fails when two
processes share a file, so that was rejected. The terminal host calls `configure("terminal-host")` at the top of its
`main()` in place of `logging.basicConfig`.

### The middleware is pure ASGI, outermost, and wraps `send` rather than buffering

`BaseHTTPMiddleware` breaks streaming bodies (the file upload reads `request.stream()`) and WebSockets, so the
middleware is a plain ASGI class like `SecurityMiddleware`. It is added after the security middleware, so it is
outermost and sees refusals, and it adds `X-Request-ID` by wrapping `send` and editing only the
`http.response.start` message. It records the status from that message, times the call, reads the route
template once the inner app has returned, and logs the access line in a `finally`.

The request ID is 32 lowercase hex digits (a UUID without dashes), the width of an OpenTelemetry trace ID, so it can
later be the trace ID unchanged. A caller's `X-Request-ID` is kept only when it already has that shape; anything
else is replaced, which stops a caller from injecting text into the log. The context variable is reset in the
`finally`. Sync routes and `asyncio.to_thread` copy the context into their worker threads, so service and
repository lines carry the ID; the background refresh loop is its own task and correctly has none.

### Route template, never the raw path

The access line carries the matched route's path template. This is a security need as well as tidiness:
`/api/files/download/{ticket}` has a credential in its raw path. FastAPI's `APIRoute` puts the route in
`scope["route"]` once it matches; Starlette's plain routes do not. So the middleware reads `scope["route"].path` when
present, labels the MCP endpoint `/api/mcp`, labels non-API paths served by the built page `<page>`, and uses
`unmatched` for anything else. The query string is never read.

### Failures: log in the middleware, re-raise, and drop uvicorn's duplicate

An unhandled exception propagates through the middleware (it sits inside Starlette's error middleware). The
middleware logs it at ERROR with the traceback and the request ID, records status 500 on the access line, and
re-raises so Starlette still sends the 500. That 500 is sent by Starlette's outermost error middleware, outside this
middleware, so the `send` wrapper never sees it. The middleware therefore also stores the ID in the ASGI scope, and
an `Exception` handler registered in `create_app` answers with the same plain-text 500 Starlette would send plus the
`X-Request-ID` header, because the ID matters most on exactly this response. Uvicorn then logs its own "Exception in ASGI application" record; a small
filter on the `uvicorn.error` logger drops that one message so the traceback appears once. Service errors that map
to 5xx are logged in the existing handlers in `routers/errors.py`, which already know the status; 4xx service errors
are left to the access line.

### Security refusals name their reason through the scope

`SecurityMiddleware` already knows why it refuses. It stores a short reason code in the ASGI scope under one
shared key (`no_token`, `bad_host`, `missing_csrf_header`, `mcp_origin`, `mcp_not_json`, `mcp_key_invalid`,
`websocket_refused`), and the request middleware copies it onto the access line. This keeps one line per request
rather than two, and the credential itself is never passed anywhere. The response bodies do not change.

### Redaction happens in the formatter, so console and file are both covered

The formatter masks attribute values whose key contains `token`, `secret`, `key`, `ticket`, `authorization`,
`cookie` or `password`, and masks `Bearer <value>` and `token=<value>` shapes inside the message and the traceback
text. Doing it in the formatter means no handler can forget it. This is a backstop: the main protection is that the
middleware never reads query strings, bodies or credentials in the first place.

### Files, rotation and the unwritable case

`backend.jsonl` and `terminal-host.jsonl` live in `<ledger_dir>/logs`, found through the existing `ledger_dir()`, with
`LEDGER_LOG_DIR` winning, the same "specific setting wins" pattern the repo already uses. A rotating handler with 5 MB
and 5 backups bounds each process at 30 MB. The handler opens its file lazily; `configure` creates the folder and, if
that fails, falls back to console only and prints one warning. The standard library's `handleError` already stops a
failed write from reaching the application.

### The terminal host receives the request ID in the control message

`TerminalHostClient._control` adds a `trace_id` field to the JSON request when a request ID is set. The host's
control handler binds it for the duration of that operation. The change is additive: an old host ignores the extra
field and an old backend sends none, so the protocol number does not change. Attach WebSocket connections carry no
ID in this change.

### Tests

Three autouse additions to `conftest.py`: set `LEDGER_LOG_DIR` to a temp folder, and after each test remove the
handlers `configure` added and close their files (Windows cannot delete an open file). Formatter and middleware tests
build a small throwaway ASGI app, so they need no real routes. One test starts the real app's `lifespan` and asserts
the file lands in the temp folder. `test_cli.py` changes because the uvicorn arguments gain `log_config=None`.

## Risks / Trade-offs

- [`scope["route"]` is missing for some route types, so labels fall to `unmatched`] -> The first task is a spike test
  over every router and the MCP mount. The fallback labels above already cover the two known non-FastAPI cases.
  Status: checked in task 4.1. `scope["route"]` holds the route only for FastAPI routes; the MCP mount and the built
  page leave it absent and set `scope["endpoint"]`. `scope["endpoint"]` alone does not mean "built page", because an
  unknown `/api` path also reaches that mount, so the page label applies only to a matched endpoint outside `/api`.
- [Uvicorn's duplicate error message differs across versions, so the traceback appears twice] -> The filter matches
  on the message prefix; a miss only duplicates a line.
  Status: checked in task 4.1. Uvicorn 0.56 logs "Exception in ASGI application" and a newline on `uvicorn.error`, so
  the filter matches the prefix.
- [Libraries such as `mcp` log at INFO per request and could flood the file] -> After the first run, pin any noisy
  library logger to WARNING in one table in `log_setup.py`. Status: assumed, not measured.
- [A user with the log file open in an editor blocks rotation on Windows] -> The write error is reported to the console
  and the app carries on; the next start rotates normally.
- [The backend writes the file synchronously on the event loop] -> At this volume (INFO plus occasional events) the
  cost is negligible. A queue-based handler was rejected as more machinery than the load needs.
- [Redaction by key name and by two message shapes misses an unusual secret] -> The middleware reads no credentials,
  bodies or query strings, and change 2 logs only IDs and counts, so the backstop is not the only protection.
- [Third-party and old-style lines have no `event` or attributes] -> Accepted until change 2 migrates them.

## Migration Plan

The change is additive. No stored data changes, and no call site changes. A first run creates `.ledger/logs/` and
the two files. Rollback is reverting the change; the leftover log files are harmless and git-ignored. The wiki page
`wiki/contributing/backend/Logging.md` is written in the same change, as the repo's convention requires.
