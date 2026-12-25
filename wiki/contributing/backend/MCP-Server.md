# Backend: MCP server

This page explains how the backend serves the Model Context Protocol (MCP), the protocol that lets a client such as Claude Code call tools on a server. It covers how the endpoint is mounted, the ten tools and the service each one calls, how the message reader filters and caps text, and how MCP keys are stored. For the user's side, see the [MCP guide](../../user-guide/additional-services/MCP-Server.md). The [MCP key](../../Glossary.md#mcp-key) is defined in the Glossary.

> Requirements live in `openspec/specs/mcp-server/spec.md`. This page describes how the code meets them, not what it must do.

## How the endpoint is mounted

Every backend serves one MCP endpoint at `/api/mcp`, with no separate process, port or start step. Each copy (stable or dev) reads only its own data, because the tools call that copy's own services.

All use of the `mcp` SDK (version 2.x, where the server class is `MCPServer`) stays in `api/app/mcp/`, so an SDK upgrade touches one package. `server.py` wires the server and `tools.py` holds the tools.

- `build_server()` makes the `MCPServer` named "The Ledger" and registers the tools on it.
- `McpEndpoint` owns the route and, on each `running()`, asks the SDK for its streamable HTTP app with `json_response=True` and `stateless_http=True`, then serves through that app's single route handler. Each tool call is therefore one `POST` and one JSON reply, with no long-lived stream through the gateway.
- `create_app` in `api/app/main.py` appends that route to the app's router, before the built page, so the page never shadows it. The SDK's app is not mounted, because a mount at `/api/mcp` would redirect `POST /api/mcp` to `/api/mcp/`.
- The SDK's session manager can run only once, but an app's lifespan can run more than once (tests start the same app repeatedly). So `lifespan` enters `app.state.mcp.running()`, which builds a fresh handler and session manager each time, and the fixed route answers 503 while none is running.
- The SDK's own host and origin check (DNS-rebinding protection) is switched off. It knows only loopback hosts and would refuse a LAN address arriving through the gateway. `SecurityMiddleware` owns that check. See [Security](Security.md#the-mcp-endpoint).

`app.mcp` is a layer in `api/tests/test_layers.py`. It may import services and schemas, and nothing imports it except `main.py`.

## The tools

Every tool is read-only and is registered with the read-only annotations (`readOnlyHint`), except two that write and are registered without them: `log_checkpoint`, which adds a note, and `save_handover`, which adds a handover. A tool is a thin function that calls the service its dashboard route calls and shapes the result with the same `schemas` helper, so its output equals the route's JSON. A `ServiceError` from a service becomes a tool error with the same message.

| Tool | Parameters (defaults) | Calls | Shaped with |
|---|---|---|---|
| `list_projects` | none | `project_service.list_projects` | `projects_json` |
| `list_sessions` | `project`, `branch`, `worktree`, `version`, `q` (empty), `sort` (`updated_at`), `direction` (`desc`), `limit`, `offset` (0) | `transcript_service.list_transcripts` | `transcript_page_json` |
| `get_session` | `session_id` | `session_service.get_session` | `session_json` |
| `read_messages` | `session_id`, `offset` (0), `limit` (50), `include_tool_results` (false) | `message_service.read_messages` | the tool's own dict |
| `get_overview` | `time_range` (`All time`), `project`, `group_by` (`project`), `bucket_minutes` | `overview_service.get_overview` | the service's dict |
| `list_live_sessions` | none | `prompt_service.live_with_prompts` | `{sessions: [...]}` |
| `get_follow_up_trace` | `number` (a follow-up's number, the `<n>` of `FU-<n>`) | `follow_up_service.trace` | where a follow-up went: `follow_up` (number, kind, title, status, project, `issues` without their titles), `current_session`, `events`, `markdown` (proposed; no handover text) |
| `get_progress_report` | `time_range` or `months`, `projects`, `include_ongoing`, `status` | `progress_report_service.get_report` | the report: `range_label`, `markdown`, `projects`, `completed_count`, `ongoing_count` |
| `log_checkpoint` | `session_id`, `note` | `checkpoint_service.log_session_note` | `{id, session_id, created_at}` |
| `save_handover` | `session_id`, `file_name`, `note` (empty) | `handover_service.save_from_session` | `{number, title, session_id, file_name}` |

`get_follow_up_trace` was called `get_issue_trace` (parameter `issue_id`) before follow-ups replaced issues. There is no alias, so a client that called the old name must use the new name and parameter.

`follow_up.issues` replaces the single field `issue_url`, which is gone, because a follow-up can have several [linked issues](API-Routes.md#linked-issues).

Rules shared by the tools:

- `limit` must be 1 to 200 (`MAX_LIMIT`), and `offset` must not be negative. Anything else is an error and no data is read. `list_sessions` takes its default `limit` from `transcript_service.DEFAULT_PAGE_SIZE`.
- `session_id` is checked against the same `SESSION_ID_PATTERN` the routes use (letters, digits and dashes, at most 64), before any service runs. So an id with a path in it is an error and no file is read.
- `list_sessions` lists every session, child sessions included, unlike the dashboard's list. Each entry carries `parent_session_id` (null for a top-level session) and the typed `status`, `status_label` and `quiet_minutes`, the same as `/api/transcripts`. `status` is absent when the registry word is not one the Ledger lists; there is no `unknown` value. `get_session` also returns `parent`, `subagents` (a tree, with type, model, times and estimated cost) and `children`, shaped by the same `session_json`.
- `list_sessions` takes one value for each filter, and passes it to the service as a one-item list. The `sort` field is the `SortField` set the Sessions page sorts by.
- `get_overview` takes `time_range` from the Overview page's labels (`All time`, `Today`, `Yesterday`, `Past week`, `Past month`, `Past quarter`, `Past year`) and `group_by` from `project`, `branch` and `worktree`. `bucket_minutes` is 30 or 60.
- `list_live_sessions` returns the same items as `/api/live`, so each carries the typed `status` (one of `working`, `working-in-background`, `needs-you`, `your-turn`, `handed-over`, `ended`; absent for an unlisted registry word), `status_label`, `status_raw`, `waiting_for` and `quiet_minutes`, never the registry's raw word.
- `get_progress_report` returns the same object as `GET /api/progress-report` (see [API routes](API-Routes.md#progress-report)), so its `markdown` equals the dashboard's Copy as text for the same range and projects. `time_range` is `day`, `week` (the default) or `month`; `months` is a list of `YYYY-MM` and replaces it (giving both is an error); `include_ongoing` is false by default. `status` is optional: `all` (the default), `ongoing`, `handed-over` or `ended`, where `completed` is accepted and read as `ended`; any other value is an error. Completed means the session ended or was handed over. Each completed task carries its pull request from `gh pr list --head <branch>`, which is looked up in the background and cached; a missing or signed-out `gh` just leaves the outcome out.
- No tool starts or estimates a Claude run (a summary, a handover the Ledger writes or the report's missing notes). `get_progress_report` stays read-only and calls no model: the route's `missing_notes` and `run` keys are added by the route, not by `get_report`, so the tool's output does not carry them. `api/tests/test_mcp_tools.py` checks the tool list and that no `cli` call is made.
- `log_checkpoint` saves `note` (at most 2,000 characters) as a checkpoint with source `session`, shown on the Timeline card as "Note from the session".
- `save_handover` saves a handover file the session wrote itself, with no Claude run. The stored text is the file without its front matter, the pointer is the file name, and `note` (at most 20,000 characters) becomes the follow-up's note. It returns the follow-up's number and title. Saving again while that follow-up is Waiting updates it. The server only reads the file: it writes no file and no line in `MEMORY.md`.
- Both writers are scoped to the calling session as far as MCP allows, because MCP carries no session identity. The call is an error from a remote caller (an MCP key never writes), for a session that is not live now, and when the request's `X-Ledger-Session` header names a different session. A local client that sends another session's id and no header is not detected; the tool descriptions tell a session to pass its own id. The checks are one function, `checkpoint_service.require_own_live_session`.
- `save_handover` takes a bare file name, never a path, and the folder comes from the session's own transcript: `<transcript's folder>/memory/`. The name starts with `handover-`, ends with `.md` and has no separator, colon or `..`. The resolved file must lie directly in that folder, so a link or junction cannot lead out. It must be a regular UTF-8 file of at most 8,000 characters, front matter included, with text under the front matter. Anything else is an error that says which, and nothing is saved.
- `list_live_sessions` reads the same live list as the Live page. Like the Live page, it shows pending prompts only to a local caller. The tool reads the request from the SDK's context and counts an unreadable request as remote.

## The message reader

`read_messages` is the only tool with no dashboard route behind it. It has two parts.

### The parser

`api/app/domain/transcript_messages.py` is pure: it takes JSONL lines and never opens a file. `parse_messages` yields `Message` records lazily, in file order, and skips a line that is not valid JSON.

By default it keeps:

- the text the user typed, and
- the text blocks Claude wrote.

With `include_tool_results` (called `include_tool_activity` in the parser) it also keeps `tool_use` blocks (the tool's `name` and its `input` as JSON text) and `tool_result` blocks (their text), each in its place in the conversation.

It always drops:

- `thinking` blocks, even with the flag. They are neither text the user wrote nor Claude's reply, and the flag is named for tool activity.
- entries that are not `user` or `assistant` (system entries), and entries marked `isMeta`, `isCompactSummary` or `isSidechain` (sub-agent turns).
- a user entry whose text starts with `<command-`, `<local-command-` or `<system-reminder>`, because Claude Code wrote those, not the user.
- empty or whitespace-only text, and any block type it does not know. The parser skips unknown types instead of failing, because the entry format is Claude Code's, not this repo's.

Each text, tool input and tool result is capped at 20,000 characters (`MAX_FIELD_CHARS`). A cut one carries `truncated: true`.

### The service

`api/app/services/message_service.py` finds the transcript through `session_service.transcript_file(session_id)`, which uses the app's own record of the session, never a path from the client. If the session is unknown, or the file is gone, it raises `NotFound` with a message that says its messages are no longer available.

It streams the file with `itertools.islice` over the parser and keeps only messages `offset` to `offset + limit + 1`. The extra message is what sets `has_more`, so the file is read only as far as the page needs. Paging is by message index over the filtered sequence, not by line. A page rescans from the top of the file, which is accepted for now.

The tool returns `{session_id, offset, has_more, messages}`. Each message holds `role`, `kind` (`text`, `tool_use` or `tool_result`), `timestamp` and whichever of `text`, `name` and `input` apply, plus `truncated` when set. A field that is `None` is left out.

## The key store

MCP keys are the credential for another device, and are handled in three layers:

- `api/app/repositories/mcp_key_store.py` is the file. `McpKeyStore` saves `{id, name, hash, created_at, last_used}` entries as `{"keys": [...]}` in `mcp-keys.json` in the data folder's `.ledger/`, or at `LEDGER_MCP_KEYS_PATH`. It writes the whole file with `write_json_atomic` under a lock. An absent file means no keys, and an unreadable file is logged and also means no keys. The stable copy's data folder is outside its code folder, so keys are per copy.
- `api/app/services/mcp_key_service.py` holds the rules. `create(name)` trims the name, which must be 1 to 64 characters and unique ignoring case (else `InvalidInput`). The key is `lk_` plus `secrets.token_urlsafe(32)`, which is 256 random bits. The store keeps only its SHA-256 hex, and `create` returns the value once, so it exists nowhere else afterwards. `list_keys` returns id, name and times, never a hash. `revoke` removes the entry and the loaded keys at once, with no restart, and raises `NotFound` for an unknown id.
- `resolve(presented)` returns a key's id, or `None`. It hashes the presented value and compares it with every stored hash using `hmac.compare_digest`, with no early exit, so timing does not show which key matched. Keys are cached in memory, so a request does not re-read the file. A hit updates `last_used` in memory, and the file is written at most once a minute per key (`LAST_USED_WRITE_INTERVAL`), so a busy client does not rewrite it on every call.

The routes in `api/app/routers/mcp_keys.py` are described in [API routes](API-Routes.md#mcp-keys). The middleware calls `mcp_key_service.resolve` through a constructor argument, so `core` imports no service. See [Security](Security.md#the-mcp-endpoint).

## Logging

The key service and the key store log as events (`mcp_key.create`, `mcp_key.revoke`, `mcp_key.unreadable` and `mcp_key.entry_skipped`), and every tool call logs `mcp.tool_call`. The events, their attributes and levels are in the [catalog](Logging.md#mcp). No event holds a key value or a hash, a tool's arguments or a tool's result, and an error is logged by its type and never its message.

A key is named by its ID in the attribute `id`, not `key_id`, because the log formatter masks any attribute whose name contains `key`. The same rule gives `mcp.tool_call` the attribute `client`, which holds the ID of the key behind the call, or `local` when the caller used no key.

One wrapper logs every tool, so a tool added later is logged without any extra code. `_with_logging` in `api/app/mcp/tools.py` wraps each function inside `register`, and the wrapper is sync when the tool is sync and async when it is async, so the SDK still runs a sync tool on a worker thread as it did before. It keeps the tool's name, description and annotations, and the tool's input and output schema are the same as the SDK derives from the bare function (a test compares them).

The wrapper needs the request to know the client, and the SDK hands the request only to a tool that declares a `Context` parameter. So the wrapper declares one itself: `__signature__` and `__annotations__` are the tool's own plus `ctx: Context` when the tool has none. The SDK reads the context parameter from them, passes it in and leaves it out of the schema. A tool that declares its own (`list_live_sessions`) receives it unchanged, and for any other the wrapper takes `ctx` out before it calls the tool. The key ID reaches the wrapper through the request's ASGI scope: `SecurityMiddleware` stores it under `security.MCP_KEY_SCOPE_KEY` when it accepts a non-local caller's key, and the wrapper reads `ctx.request_context.request.scope`.

Two things were assumed in the design and are now checked by tests that call the tools through `POST /api/mcp`: the SDK does read the context parameter from the wrapper's `__signature__`, and a sync tool runs in the request's context, so the line carries the request's `trace_id` (the same value as the `X-Request-ID` response header). Both hold, so the fallbacks the design named (a context variable set by the middleware for the key ID, and a catalog note that the line has no `trace_id`) were not needed.

## Tests

- `api/tests/test_mcp_endpoint.py` covers the mount and the access rules.
- `api/tests/test_mcp_tools.py` covers each tool against its route, the limit and id checks, that no tool changes state, and the `mcp.tool_call` line: one per call, `local` or the key's ID, no argument or result data, the request's `trace_id`, and unchanged schemas. `api/tests/core/test_security.py` covers the key ID left in the scope.
- `api/tests/domain/test_transcript_messages.py` covers the parser over fixture lines, and `api/tests/services/test_mcp_key_service.py` and `api/tests/repositories/test_mcp_key_store.py` cover the keys. See [Testing](../Testing.md).

## Checked and unchecked

- Checked: every tool name, parameter, default and rule above against `api/app/mcp/tools.py`, `api/app/domain/transcript_messages.py`, `api/app/services/message_service.py`, `api/app/services/mcp_key_service.py` and `api/app/repositories/mcp_key_store.py`.
- Checked: the logging section against `api/tests/test_mcp_tools.py`, `api/tests/core/test_security.py`, `api/tests/test_mcp_key_routes.py`, `api/tests/services/test_mcp_key_service.py` and `api/tests/repositories/test_mcp_key_store.py`, which assert each event through the app's own endpoint and stand-in apps.
- Unchecked: no live MCP client was run against the endpoint for this page.
