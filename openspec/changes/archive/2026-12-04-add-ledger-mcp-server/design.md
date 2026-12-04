# Design

## Context

See `proposal.md` for why. The facts below shape how.

- `api/app/core/security.py` is one ASGI middleware over every request. A local request (loopback client, no proxy headers) needs no token but must name a loopback `Host`. Any other request needs the in-memory access token, which exists only while Remote mode is on. Every non-`GET`/`HEAD` request also needs `X-Requested-With: ledger`.
- The gateway's `location /api/` already proxies to the backend and adds `X-Forwarded-For`. A request through it is therefore never local, and `/api/mcp` needs no gateway change. The gateway serves HTTPS only, with a self-signed certificate.
- The data the tools need already has service entry points: `transcript_service.list_transcripts` (the Sessions page), `session_service.get_session` (session detail), `project_service.list_projects`, `overview_service.get_overview` and the live snapshot behind `/api/live`.
- Nothing reads a session's message text today. `domain/context/tail.py` (`transcript_path`) finds the `.jsonl` file, and the detail view reads turns for token figures only.
- Pairing data lives in `devices.json` in the data folder's `.ledger/`, written with `write_json_atomic`. The stable copy's data folder is outside the code folder, so anything stored beside it is per copy.
- The startup banner (`infra/banner.py`, `build_banner(frontend_port=...)`) prints only the frontend address and does not know the backend port or the copy's role.

## Goals / Non-Goals

**Goals:**

- One MCP endpoint per backend, with no new process, port or start step.
- Tool output that matches the dashboard, because both call the same services.
- An MCP key that can never widen access beyond `/api/mcp`.

**Non-Goals:**

- MCP resources, prompts or server-sent notifications. The endpoint offers tools only.
- Reaching a copy from outside the network (tunnels, cloud sessions).
- Making clients trust the gateway certificate automatically.
- A command-line way to manage keys.

## Decisions

### Mount the MCP SDK inside the FastAPI app

Use the official `mcp` Python SDK, 2.x line, and its `MCPServer` (1.x called it FastMCP). Mount its `streamable_http_app(stateless_http=True, json_response=True)` at `/api/mcp`. The SDK's own host check (`transport_security`) is left to the Ledger's middleware, which already applies the loopback-host rule and lets gateway requests through. Its session manager runs inside the app's existing `lifespan`. Stateless JSON mode means each tool call is one `POST` and one JSON reply. That matches the middleware's request model and needs no long-lived stream through the gateway.

Alternatives considered:
- A separate MCP process started by `Start-Ledger.ps1`, calling the HTTP API. That means a new port, a new process to supervise, an HTTP hop, and a second way for numbers to drift from the dashboard.
- A stdio server that Claude Code launches. It can't be reached from another device and doesn't start with the Ledger.
- Writing the JSON-RPC protocol by hand. That copies protocol details the SDK already keeps current.

### Tools call services, never routes

Each tool is a thin function in a new `api/app/mcp/` package (`server.py` for wiring, `tools.py` for the tools). It calls the same service function its route calls and shapes the result with the existing `schemas` helpers (`transcript_item`, `detail_json`, `recap_json`). Tool parameters mirror the route parameters, so the Sessions page's filters and sort fields carry over unchanged. Session ids are validated with the same `SessionId` pattern as the routes.

Tools: `list_projects`, `list_sessions`, `get_session`, `get_overview`, `list_live_sessions`, `read_messages`.

### A new message reader in the domain layer

`domain/transcript_messages.py` holds a pure parser from transcript JSONL lines to messages. The service (`services/message_service.py`) finds the file through `session_service`'s own record of the session's working directory, never a client-supplied path, and pages through it.

- By default, the reader keeps `user` entries whose content is text the user typed and `assistant` text blocks. It drops entries that carry a `tool_result`, plus `tool_use`, `thinking`, system and meta entries (command output, compaction summaries).
- With `include_tool_results`, it also keeps `tool_use` blocks (name and input) and `tool_result` blocks, in file order.
- Each text, input or result is capped at 20,000 characters and marked `truncated: true` when cut.
- Paging is by message index over the filtered sequence. The reply carries `has_more`. The file is streamed line by line and the reader stops after `offset + limit` kept messages.

Thinking blocks stay out even with the flag. They are neither text the user wrote nor Claude's reply, and the flag is named for tool activity. Including them later would be a separate option.

### MCP keys: per-copy file of hashes

`repositories/mcp_key_store.py` stores `{id, name, hash, created_at, last_used}` entries in `.ledger/mcp-keys.json` (or `LEDGER_MCP_KEYS_PATH`), written with `write_json_atomic`, in the same pattern as `device_store`.

- A key is `lk_` + `secrets.token_urlsafe(32)`. The prefix makes a leaked key recognisable in logs and config files.
- The stored hash is SHA-256 of the key. The key is 256 random bits, so a slow password hash adds nothing.
- Lookup hashes the presented key and compares it with each stored hash using `hmac.compare_digest`.
- `last_used` is updated in memory on each use and written at most once a minute, so a busy client doesn't rewrite the file on every call.

`services/mcp_key_service.py` holds create, list, revoke and `resolve(key) -> key id | None`. Routes in `routers/mcp_keys.py` (`GET`/`POST /api/mcp-keys`, `DELETE /api/mcp-keys/{id}`) refuse non-local requests with 403, like `/api/settings`. Because they are ordinary routes, they still need the CSRF header, which the frontend already sends.

### Middleware: one path-scoped branch

`SecurityMiddleware._check` gains one branch for `/api/mcp` and paths under it, before the general token check.

- **Browser guard, any caller.** Refuse with 403 if an `Origin` header is present. Refuse a `POST` whose `Content-Type` is not `application/json`. A browser can only send a cross-site `POST` without a preflight for a few plain content types, and with no CORS middleware the preflight always fails. Requiring JSON therefore does the job `X-Requested-With` does elsewhere. Refusing `Origin` also covers the MCP transport's own advice to validate it.
- **Local.** Same loopback-`Host` rule as today, with no key needed.
- **Non-local.** Serve only if the access token currently exists (Remote mode on) and the bearer value resolves to an MCP key. The access token itself is not accepted here.
- **Skip the CSRF check.** Do not apply the `X-Requested-With` check to this path.

Everywhere else nothing changes, so an MCP key sent to another path fails the token comparison as before. The middleware takes the resolver as a second callable, as it already takes `token`. That keeps `core` free of service imports.

Alternative considered: accept either the access token or a key at `/api/mcp`. That was rejected because the token is short-lived and browser-held, and the user chose keys as the MCP credential.

### Startup hint

`build_banner` gains `backend_port` and `stable` arguments and prints the MCP address and `claude mcp add --transport http <name> http://localhost:<port>/api/mcp`, where the name is `ledger` or `ledger-dev` (from `core.instance`). The command for another device is shown only in the Settings dialog, because it carries a key and the gateway address. The dialog builds it from the address the Remote mode panel already shows, with `--header "Authorization: Bearer <key>"`.

### Settings UI

`SettingsPage` gets an "MCP keys" section built from the existing shared components: a list, a name field with a create button, `ConfirmDialog` for revoke, and a one-time dialog for the new key. The API layer gets `mcpKeys` queries and mutations in `web/src/api/`.

## Risks / Trade-offs

- [The gateway certificate is self-signed, so Claude Code on another device rejects it] → The wiki page explains exporting the certificate and setting `NODE_EXTRA_CA_CERTS` on that device. The key dialog links to it.
- [A key copied into a config file can leak] → Keys are read-only, scoped to one path, usable only while Remote mode is on, revocable one by one, and their last use is visible.
- [The `mcp` SDK is a new, fast-moving dependency] → Pin a minor version range in `requirements.txt`. All SDK use stays in `app/mcp/server.py`, so an upgrade touches one file.
- [Long transcripts make paged reads re-scan from the top] → Accepted for now, because the reader stops at `offset + limit`. An index can come later without changing the tool.
- [The JSONL entry format is Claude Code's, not ours] → The parser skips unknown entry and block types instead of failing. Tests use fixture lines covering each known type.

## Migration Plan

This is additive. A copy without `mcp-keys.json` starts with no keys. Existing clients and routes are unchanged except that `/api/mcp` now exists. To roll back, remove the mount and the middleware branch. A leftover `mcp-keys.json` is harmless.

## Open Questions

- The exact SDK version to pin depends on what is current when the change is applied.
