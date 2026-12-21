# Tasks

Run every command from `api/` unless a task says otherwise, through `api\.venv\Scripts\python.exe`. Use mock data
and temp folders only; no task writes to the real data folder. Layer rule: everything new is in `api/app/core/` and
imports only the standard library, Starlette and other `core` modules.

## 1. Environment

- [x] 1.1 Create `api/.venv` in this worktree (`python -m venv .venv`), install `requirements.txt` and `requirements-dev.txt` into it, and verify `.venv\Scripts\python.exe -m pytest tests/test_layers.py tests/test_cli.py -q` passes before any change.

## 2. Record format, request-ID context and redaction

- [x] 2.1 Add `api/app/core/log_context.py` with the request-ID context variable (get, set, reset) and `log_event(logger, level, event, message, /, **attributes)`, which passes attributes in one `extra` entry; and treats an `exc_info` keyword as the exception to attach rather than an attribute; verify `api/tests/core/test_log_context.py` shows an attribute named `name` or `level` logs without error, that the event name and attributes reach the record, and that `exc_info=True` inside an `except` block puts the traceback on the record and not in the attributes.
- [x] 2.2 Add `api/app/core/log_format.py` with the JSON formatter (fields `timestamp`, `severity_text`, `severity_number`, `body`, `attributes`, `resource`, `trace_id` when set; exception type, message and traceback as `exception.*` attributes) and the console formatter (time, level, logger, body, attributes, first 8 characters of the request ID); verify `api/tests/core/test_log_format.py` covers each field, the five severity numbers, a line with no request ID, an old-style `%`-formatted message with empty attributes, and an exception.
- [x] 2.3 Add redaction to both formatters (attribute keys containing token, secret, key, ticket, authorization, cookie or password become `***`; `Bearer <value>` and `token=<value>` are masked in the body and the traceback); verify the same test file shows a secret attribute, a bearer value in a message and a `token=` pair in a traceback are all masked, and that a non-secret value is untouched.
- [x] 2.4 Create `wiki/contributing/backend/Logging.md` with its purpose, the record shape and the redaction rules, add a routing row to `CLAUDE.md` and `api/CLAUDE.md`, and verify `python scripts/check_docs.py` (run from the repo root) passes.

## 3. Setup function, files and level

- [x] 3.1 Add `api/app/core/log_setup.py` with `configure(service)`: handlers on the root logger, console plus a rotating file (5 MB, 5 backups, lazy open) at `<ledger_dir>/logs/<service>.jsonl` with `LEDGER_LOG_DIR` winning, tagged so a second call replaces rather than duplicates, and a `reset()` that removes and closes them; verify `api/tests/core/test_log_setup.py` covers the default folder, the `LEDGER_LOG_DIR` override, rotation after 5 MB, and a second `configure` leaving one handler of each kind.
- [x] 3.2 Add level handling (`LEDGER_LOG_LEVEL`, default INFO, a bad value falls back to INFO and writes one WARNING line) and the unwritable-folder fallback (console only, one console warning, `configure` does not raise); verify the same test file covers DEBUG appearing and INFO not hiding polls, the bad value, and a log folder path that is a file.
- [x] 3.3 Add autouse fixtures to `api/tests/conftest.py` that set `LEDGER_LOG_DIR` to a temp folder and call `reset()` after each test; verify the full `tests/core` run leaves nothing under `api/.ledger/logs` (`git status` stays clean).
- [x] 3.4 Add the "Files, level and rotation" section to `wiki/contributing/backend/Logging.md` (locations, `LEDGER_LOG_DIR`, `LEDGER_LOG_LEVEL`, the 30 MB bound per process); verify `python scripts/check_docs.py` passes.

## 4. Request middleware

- [x] 4.1 Write a throwaway-app spike test in `api/tests/core/test_request_log.py` that records what `scope["route"]` holds after a FastAPI route, the MCP mount (`app.state.mcp.route()`), the built-page mount and an unknown path, and what message uvicorn logs for an unhandled exception; verify the observed values are written as comments above the assertions and the design's two unchecked risks are settled. If either differs from the design, stop and update `design.md` before going on.
- [x] 4.2 Add `api/app/core/request_log.py`, a pure ASGI middleware that sets the request ID (kept from a caller only when it is 32 lowercase hex), adds `X-Request-ID` by wrapping `send` on `http.response.start`, and resets the context in a `finally`; verify the test file covers generated, valid caller, unusable caller and refused-request cases, and that a streamed upload through the middleware still arrives whole.
- [x] 4.3 Add the `http.request` access line (method, route template with the `/api/mcp`, `<page>` and `unmatched` fallbacks, status, duration in ms, local flag) and the one-line WebSocket end line (route template, close code, duration), with the level rules (5xx ERROR, 4xx WARNING, other non-GET/HEAD INFO, GET/HEAD DEBUG); verify tests cover each level, a download-ticket path logging only the template, a WebSocket query string never appearing, and an unknown path logging `unmatched`.
- [x] 4.4 Log an unhandled exception at ERROR with its traceback and request ID, record status 500 on the access line, and re-raise; verify a test shows the caller still gets a 500 and exactly one ERROR line carries the traceback.
- [x] 4.5 Add the "Request ID and access lines" section to `wiki/contributing/backend/Logging.md`; verify `python scripts/check_docs.py` passes.

## 5. Refusal reasons and service errors

- [x] 5.1 In `api/app/core/security.py`, store a reason code in the ASGI scope under one shared key whenever a request or WebSocket is refused (`no_token`, `bad_host`, `missing_csrf_header`, `mcp_origin`, `mcp_not_json`, `mcp_key_invalid`, `websocket_refused`), without changing any response body or status, and have `request_log.py` copy it onto the access line; verify `api/tests/core/test_security.py` still passes unchanged and gains one case per reason that checks the logged line carries the reason and not the presented token.
- [x] 5.2 In `api/app/routers/errors.py`, log at ERROR, through `log_event`, each service error whose status is 5xx (type and message, request ID from context); verify `api/tests/services/test_errors.py` or a new router test shows an `OperationFailed` and a `StorageFull` produce one ERROR line and still return their status, and a 4xx error adds no ERROR line.
- [x] 5.3 Add the "What is always logged" section (failures, refusal reasons, never-logged list) to `wiki/contributing/backend/Logging.md` and one sentence on refusal logging to `wiki/contributing/backend/Security.md`; verify `python scripts/check_docs.py` passes.

## 6. Wire it into the app

- [x] 6.1 In `api/app/main.py`, call `configure("backend")` first in `lifespan`, add the request middleware after `SecurityMiddleware` so it is outermost, register an `Exception` handler (in `request_log.py`) that returns Starlette's plain-text 500 with the `X-Request-ID` read from the scope, and log the `app.start` line (process ID, role, version when present, level, log file path); verify `api/tests/test_main.py` starts the real app's `lifespan` with the test log folder and finds one `app.start` line in the file under it, and that a route raising an unexpected exception returns a 500 with the same `X-Request-ID` as its ERROR line.
- [x] 6.2 In `api/app/cli.py`, pass `log_config=None` to both `uvicorn.run` calls, and add the filter that drops uvicorn's duplicate "Exception in ASGI application" record using the message observed in task 4.1; update `api/tests/test_cli.py` for the new arguments and verify it passes.
- [x] 6.3 Verify no line is written twice in reload mode: a test (or a documented manual check with `python -m app --reload` against a temp `LEDGER_LOG_DIR` and `LEDGER_DATA_DIR`) shows one `app.start` line per server start.
- [x] 6.4 Add the "Startup and reload mode" section to `wiki/contributing/backend/Logging.md`, and add the `LEDGER_LOG_DIR` autouse fixture to the list in `wiki/contributing/Testing.md`; verify `python scripts/check_docs.py` passes.

## 7. Terminal host

- [x] 7.1 In `api/app/terminal_host/__main__.py`, replace `logging.basicConfig` with `configure("terminal-host")`; verify `api/tests/test_terminal_host_server.py` (or a new test next to it) shows the host writes `terminal-host.jsonl` in the temp folder and never `backend.jsonl`.
- [x] 7.2 In `api/app/infra/terminal_host_client.py`, add `trace_id` to the control request JSON when a request ID is set; in `api/app/terminal_host/server.py`, bind it for the duration of that control operation and reset it after; verify a test shows a start request sent inside a request ID produces host lines with that `trace_id`, a request sent with none produces lines without one, and an old-style request with no `trace_id` key still works.
- [x] 7.3 Add the "Terminal host" section to `wiki/contributing/backend/Logging.md` and a line to `wiki/contributing/services/Hooks.md` or the terminal page that names the host's log file; verify `python scripts/check_docs.py` passes.

## 8. Integration checks

- [x] 8.1 Run the full backend suite from `api/` with pytest's default temp folder (not `--basetemp`), then `pytest ../scripts/tests`, then `openspec validate add-backend-logging --strict` from the repo root; verify all three exit 0.
- [x] 8.2 Start the backend once from a checkout with `LEDGER_DATA_DIR` and `LEDGER_LOG_DIR` pointing into `.scratch/`, no Remote mode, call two routes and one refused request over loopback, and verify `backend.jsonl` holds the `app.start` line, the access lines with one shared `trace_id` per request, the refusal reason, no query string and no secret; then delete the `.scratch/` folder contents.

## Workflow follow-up

- Archive the change after review, then propose and apply `migrate-services-to-structured-logging`, which adjusts its docs to the final shape of this change.
