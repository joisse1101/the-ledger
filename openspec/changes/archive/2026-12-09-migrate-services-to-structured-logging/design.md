# Design

## Context

See proposal.md for why. This design was revised on 2026-12-09 against the built and archived `add-backend-logging`.
That change provides, in `api/app/core/`, the event helper `log_event(logger, level, event, message, /,
**attributes)` (it accepts an `exc_info` keyword), a request ID on every line a request causes, and handlers on the
root logger. The request ID is not stored on the log record: `JsonFormatter` reads it from a context variable at the
moment it formats the line. A line written outside the request's context, for example from a background thread, has
no `trace_id`.

Today's call sites are known. 44 calls across 20 modules use three logger-naming styles: `"ledger"`,
`"ledger.remote"` and `__name__`. Their messages are free-form (`file_drop op=upload name=%s size=%d`). Three more
modules, all added by `add-backend-logging`, already log events but name their logger with a string literal:
`main.py` (`"ledger"`), `routers/errors.py` (`"ledger.errors"`) and `core/request_log.py` (`"ledger.request"`). Six
services that change state log nothing: `session_service` (delete, open-repo), `project_service` (delete),
`decision_service` (answer), `auto_approve_service`, `remote_service` and `snapshot_service` (rescan). Five existing
tests in four files read the old text or the logger name `"ledger"`: `tests/test_file_routes.py` (two),
`tests/domain/test_context.py`, `tests/infra/test_remote_gateway.py` and
`tests/repositories/test_settings_store.py`. Three tests of `add-backend-logging`
(`tests/core/test_request_log.py`, `tests/core/test_security.py`, `tests/services/test_errors.py`) each carry their
own copy of a fixture that keeps only records whose logger name starts with `"ledger"`.

The layer rules still hold: `routers` stay free of logging beyond what change 1 adds in `errors.py`, and
`services`, `repositories`, `domain` and `infra` log through `app.core`, which they may import.

## Goals / Non-Goals

**Goals:**
- Every state change and failure in the backend is a named event with attributes, searchable in the JSON file.
- One convention, enforced by a test, so new code follows it without being told.
- No behavior change: only logging calls move.

**Non-Goals:**
- Logging for read-only routes (the access line covers them).
- Changing what any route, service or response does.
- A log viewer, metrics or the OpenTelemetry SDK.

## Decisions

### Loggers are named by module

Every module uses `logging.getLogger(__name__)`. This is the standard Python convention and removes the three
competing styles. The exploration suggested a `ledger.<module>` prefix; that is dropped because change 1 puts
handlers on the root logger, so a prefix no longer decides what is captured, and `__name__` already identifies the
module. The three loggers that `add-backend-logging` named with literals are renamed too, in group 1, so the guard
test below has no exceptions to carry. The cost is that the existing tests that filter on `"ledger"` are rewritten
to read events instead of logger names.

### Event names are `<area>.<action>`; the old `op=` text becomes the event

`file_drop op=upload` becomes event `file_drop.upload`. The old `result=disk_full` becomes the attribute `result`.
Allowed attributes are identifiers, counts, sizes, durations, the names of changed settings and error types. For a
failure the helper is given `error_type` (and `errno` for an `OSError`); the message text of an exception is not an
attribute, because it can carry a user's path, and `exc_info=True` is used only for unexpected failures. The
catalog of events is in the spec by area, and `wiki/contributing/backend/Logging.md` is its readable copy.

Three rules about attribute names come from the built formatter. First, it writes `***` for any attribute whose name
contains `token`, `secret`, `key`, `ticket`, `authorization`, `cookie` or `password`, so an attribute called
`key_id` would be masked. MCP key events therefore use `id`, and `mcp.tool_call` uses `client` for the key ID or
`local`. Second, `event` and `exc_info` are reserved and no attribute may use them. Third, a duration is named
`duration_ms`, as in the access line, and the outcome of an operation is `result`, not `reason`, which the access line
already uses for a refused request.

Two events of `add-backend-logging` do not follow the no-exception-text and reduced-path rules, and stay as built:
`request.service_error` carries `error_message`, which is the text the client already receives, and
`log.file_unavailable` carries the log folder's path and the error text, which the problem cannot be diagnosed
without. The wiki catalog lists them as exceptions.

### A success is logged in the service, once, after it happens

Routers stay HTTP-only, so the event is logged in the service (or in the repository or infra module that owns the
failure). It is logged after the change succeeded, so a refused or failed attempt never leaves a success line.
Failures that the service already turns into a service error are logged where they are first known and not again by
callers.

### Paths are reduced to their last segment

The privacy rule from the exploration: identifiers yes; transcript text, tool input, secrets and credentials no;
paths reduced to a last name segment with `Path(p).name`, except where a failure cannot be diagnosed without the full
path (the git worktree add failure keeps it). Two existing values change under this rule: the device pairing short code
is dropped, and the project and state-file paths that old messages printed in full are reduced.

### MCP tool calls are logged by one wrapper at registration

All tools are registered in `tools.register(server)`, so one wrapper there logs `mcp.tool_call` (tool name, key ID or
`local`, duration, `result`) for every tool, present and future. The key ID reaches it through the request
scope: when `SecurityMiddleware` accepts an MCP key (`_check_mcp`, non-local callers only) it already holds the
resolved key ID, and it now stores it in the scope under `security.MCP_KEY_SCOPE_KEY`. A local caller has no key, so
the wrapper logs `local`. Arguments and results are never logged.

The SDK passes a request only to a tool that declares a `ctx: Context` parameter, and only `list_live_sessions`
does. So the wrapper gives itself a `__signature__` (Python's override for the signature a library sees) and a matching `__annotations__` (the SDK reads the type hints from there, and `functools.wraps` would copy the wrapped tool's, which lack `ctx`), made of
the wrapped tool's parameters plus a `ctx: Context` one when it has none, and passes `ctx` on when the tool does
declare it. The SDK leaves the context parameter out of a tool's schema, so the schema stays the same, and the
existing tool-list tests check that. Two assumptions were made here and
task 4.3 checked both through the app's own `POST /api/mcp`: the SDK finds the context parameter through the
wrapper's signature, and stateless HTTP runs the tool inside the request's context so the line carries `trace_id`.
Both held, so no fallback (a context variable set by `SecurityMiddleware`) was needed.

### A shared test helper reads events, not message text

`api/tests/log_events.py` holds a `logged` fixture and an `events` function; `conftest.py` makes the fixture
available to every test. The fixture is a root-logger handler that formats each record with `JsonFormatter` while the
request is still running and keeps the parsed line. It cannot use `caplog`, because `trace_id` is read from a context
variable at format time and the record does not store it. This is the fixture that `add-backend-logging` already
copied into three tests, now in one place, and it keeps only records whose logger name starts with `app.` (the test
client's library logs a line per request too). `events(lines)` returns `(event, severity, attributes)` tuples, so a
test asserts `("file_drop.upload", "INFO", {"name": "a.txt", "size": 19, "result": "ok"})` and does not depend on
wording. The five old text-matching tests and the three copied fixtures move to it. A test that checks a secret never
appears searches the whole parsed line (body, attributes and exception), not the event alone.

### A guard test keeps the convention

`api/tests/test_logging_conventions.py` parses every module under `api/app/` and fails when `logging.getLogger` is
given a string literal, or when `.debug`, `.info`, `.warning`, `.error`, `.exception`, `.critical` or `.log` is called
on `logging` or on a name bound from `logging.getLogger(...)`, instead of going through the event helper. A
`getLogger()` with no argument (the root logger, used by `log_setup.py` and `mcp/server.py`) is allowed. Only
`core/log_context.py`, which defines the helper and calls `logger.log`, is exempt. It follows the style of
`test_layers.py`, so a violation fails the build and not a review.

### Group order

Smallest and most isolated first, so a mistake in the pattern shows early: convention, helpers and the three renamed
loggers, files, devices,
MCP, settings and widget, prompts and auto-approve, Remote mode, sessions, projects and snapshot, then terminals (the
largest, it includes the host process). Each group is one commit.

## Risks / Trade-offs

- [A service's failure is logged twice, once as a domain event and once by change 1's generic 5xx line
  (`request.service_error`)] -> Accepted and decided: the generic line stays. The two carry different information
  (the event has the file name and reason; the generic line has the status), and suppressing it would make every
  service tell the handler that it already logged. A disk-full upload therefore leaves one WARNING event and one
  ERROR line with status 507.
- [The MCP wrapper's `__signature__` is not honoured by the SDK, or the tool runs outside the request's context] ->
  Task 4.3 checks both and names the fallbacks in the design's MCP section.
- [Touching about 30 modules risks an accidental behavior change] -> Only logging calls change. Each group runs its
  own area's tests; the full suite runs once at the end.
- [An old test still depends on the old text or the logger name] -> The five known tests and the three copied
  fixtures are named in the tasks; the guard test and the full run catch any other.
- [The catalog drifts between the spec, the wiki and the code] -> The wiki is the readable copy, the spec is the
  contract, and each area's test asserts its events, so a rename fails a test.
- [The MCP wrapper changes how the SDK reads a tool's signature] -> `functools.wraps` plus the existing MCP tool
  tests, which assert the tool list and schemas.

## Migration Plan

No data or protocol changes. The log text changes, so anyone who searched the old messages must use the new event
names; the wiki catalog lists the old-to-new mapping for the lines that existed. Rollback is reverting a group's
commit; groups are independent because each area's modules do not share call sites.

## Open Questions

None. The question about the generic 5xx line is decided in the risks above.
