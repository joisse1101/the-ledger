# Proposal

## Why

The backend already calls Python's `logging` in about 24 files, but nothing sets logging up. Python then drops every
INFO line (device pairing, file drop, terminal start, auto-approve) and prints only warnings. Uvicorn's access
log is off on purpose, so no line says which route was hit, how it ended or how long it took. A service error that
becomes a 500 response is never logged. The terminal host's output goes to `DEVNULL`. The only record is a console
window that disappears when it closes. Nobody can trace an error after it happened, and the global rules ask for a
correlation ID on every request and structured logs.

## What Changes

- Add one logging setup in `api/app/core/`, started when the backend starts (never at import). It writes readable
  lines to the console and JSON lines to a size-capped rotating file under the data folder.
- Shape each JSON record after the OpenTelemetry log data model (timestamp, severity text and number, body,
  attributes, resource, trace ID), using Python's built-in `logging` and no OpenTelemetry package.
- Add a request middleware, outermost, that gives every request a 32-hex-digit request ID, puts it on every log line
  the request causes, and returns it in an `X-Request-ID` response header.
- Log one access line per request: method, route template, status and duration. Never the query string, never the
  raw path. Polled GETs that succeed log at DEBUG, so INFO stays readable.
- Log what is silent today: unhandled exceptions with their traceback, service errors that become 5xx responses,
  and refusals from the security middleware (401 and 403).
- Mask secrets (tokens, keys, tickets, `Authorization` values) before anything is written.
- Add `log_event(...)`, one helper that logs an event name plus key/value attributes. Change 2 uses it to migrate
  the existing call sites.
- Run the terminal host's logging through the same setup, into its own file, and pass the request ID on the
  backend's control requests so the host's lines carry it.
- Start uvicorn with `log_config=None` so its own lines go through the same setup.
- Add an autouse test fixture that points the log folder at a temp folder, like the existing per-file fixtures.
- Add a wiki page, a `CLAUDE.md` routing row and a new spec.

Out of scope: moving the existing log call sites onto the new helper and naming scheme (change
`migrate-services-to-structured-logging`), a log viewer in the dashboard, and the OpenTelemetry SDK or an exporter.

## Capabilities

### New Capabilities
- `backend-logging`: where the backend's logs go, the shape of a record, the request ID, the per-request access
  line, what is always logged, what is never logged, and how the setup behaves in tests and reload mode.

### Modified Capabilities

None. `stable-instance` already says one setting moves all of the backend's state under the data folder, and the
log folder sits under it.

## Impact

- New code: `api/app/core/` (logging setup, formatter, request-ID context, request middleware), a few lines in
  `api/app/main.py`, `api/app/cli.py` and `api/app/routers/errors.py`, the terminal host's `__main__.py` and
  `terminal_host_client.py`.
- Tests: new tests under `api/tests/core/`; `api/tests/test_cli.py` changes because the uvicorn arguments change;
  `api/tests/conftest.py` gains one autouse fixture.
- No new dependencies. New files at runtime: `<data folder>/.ledger/logs/backend.jsonl` and
  `terminal-host.jsonl`, each rotating at 5 MB with 5 kept. `.ledger/` is already git-ignored.
- Docs: new `wiki/contributing/backend/Logging.md`, a row in `CLAUDE.md` and `api/CLAUDE.md`, a line in
  `wiki/contributing/backend/Security.md`.
- No API contract changes. The only wire change is one added response header.
