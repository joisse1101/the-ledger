# Design

## Context

See proposal.md for why. This design is written against the plan for `add-backend-logging`, not its finished code. It
assumes that change provides, in `api/app/core/`, an event helper `log_event(logger, level, event, message, /,
**attributes)` that accepts an `exc_info` keyword, a request ID on every line a request causes, and a handler on the
root logger. The first task group re-reads that code and revises these artifacts where it differs.

Today's call sites are known. About 50 calls across 24 modules use three logger-naming styles: `"ledger"`,
`"ledger.remote"` and `__name__`. Their messages are free-form (`file_drop op=upload name=%s size=%d`). Six
services that change state log nothing: `session_service` (delete, open-repo), `project_service` (delete),
`decision_service` (answer), `auto_approve_service`, `remote_service` and `snapshot_service` (rescan). Existing
tests read the old text and the logger name `"ledger"` in `tests/test_file_routes.py`,
`tests/domain/test_context.py`, `tests/infra/test_remote_gateway.py` and
`tests/repositories/test_settings_store.py`.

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
module. The cost is that the six existing tests that filter on `"ledger"` are rewritten to read events instead of
logger names.

### Event names are `<area>.<action>`; the old `op=` text becomes the event

`file_drop op=upload` becomes event `file_drop.upload`. The old `result=disk_full` becomes the attribute `result`.
Allowed attributes are identifiers, counts, sizes, durations, the names of changed settings and error types. For a
failure the helper is given `error_type` (and `errno` for an `OSError`); the message text of an exception is not an
attribute, because it can carry a user's path, and `exc_info=True` is used only for unexpected failures. The
catalog of events is in the spec by area, and `wiki/Backend/Logging.md` is its readable copy.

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
`local`, duration, `result`) for every tool, present and future. It keeps the wrapped function's signature
(`functools.wraps`) so the SDK still builds the tool's schema from it. The key ID reaches it through the request
scope: when `SecurityMiddleware` accepts an MCP key it already holds the resolved key ID, and it now stores it
in the scope under one key; the wrapper reads it from the request the SDK passes in. Arguments and results are never
logged.

### A shared test helper reads events, not message text

`api/tests/log_events.py` turns `caplog` records into `(event, level, attributes)` tuples, so a test asserts
`("file_drop.upload", INFO, {"name": "a.txt", "size": 19, "result": "ok"})` and does not depend on wording. The six
existing text-matching tests move to it. Tests that check a secret never appears assert on the whole record
(message and attributes), not on the event alone.

### A guard test keeps the convention

`api/tests/test_logging_conventions.py` parses every module under `api/app/` and fails when a logger is named with a
string literal, or when `log.info`, `.warning`, `.error`, `.exception`, `.debug` or `.critical` is called directly
instead of through the event helper. The core logging modules are exempt. It follows the style of
`test_layers.py`, so a violation fails the build and not a review.

### Group order

Smallest and most isolated first, so a mistake in the pattern shows early: convention and helpers, files, devices,
MCP, settings and widget, prompts and auto-approve, Remote mode, sessions, projects and snapshot, then terminals (the
largest, it includes the host process). Each group is one commit.

## Risks / Trade-offs

- [The helper or record shape in change 1 differs from this plan] -> Group 1 re-reads the built code and revises this
  change with `/opsx:update` before any call site moves.
- [A service's failure is logged twice, once as a domain event and once by change 1's generic 5xx line] -> Accepted
  for now because the two carry different information (the event has the file name and reason; the generic line
  has the status). Decide whether to suppress the generic line after reading change 1's code.
- [Touching about 30 modules risks an accidental behavior change] -> Only logging calls change. Each group runs its
  own area's tests; the full suite runs once at the end.
- [An old test still depends on the old text] -> The six known tests are named in the tasks; the guard test and
  the full run catch any other.
- [The catalog drifts between the spec, the wiki and the code] -> The wiki is the readable copy, the spec is the
  contract, and each area's test asserts its events, so a rename fails a test.
- [The MCP wrapper changes how the SDK reads a tool's signature] -> `functools.wraps` plus the existing MCP tool
  tests, which assert the tool list and schemas.

## Migration Plan

No data or protocol changes. The log text changes, so anyone who searched the old messages must use the new event
names; the wiki catalog lists the old-to-new mapping for the lines that existed. Rollback is reverting a group's
commit; groups are independent because each area's modules do not share call sites.

## Open Questions

- Whether to drop the generic 5xx line from change 1 when a service has already logged the same failure. This
  can be decided after change 1 is built and does not change the spec or the task list.
