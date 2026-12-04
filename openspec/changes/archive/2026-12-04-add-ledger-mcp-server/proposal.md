# Proposal

## Why

The installed (stable) copy keeps its data outside the repo, in `%LOCALAPPDATA%\Ledger`. To explore session data from Claude Code, a session has to go through the backend. The backend only speaks the dashboard's HTTP API, and Claude Code cannot use that API as tools. An MCP (Model Context Protocol) endpoint gives Claude Code the same view the portal gives: sessions by project and branch, a session's details and messages, and the overview stats. A Claude Code on another machine on the network gets the same tools with a key.

## What Changes

- Each Ledger copy, stable or dev, serves an MCP endpoint at `/api/mcp` from its own backend, over its own data. It starts and stops with the backend.
- The endpoint offers read-only tools: list projects, list sessions (filter by project, branch, worktree or text; sort; paging), get one session, overview stats, live sessions, and read a session's messages.
- The messages tool returns only the text the user and Claude wrote, one page at a time. Tool calls and their results are added only when the caller sets `include_tool_results: true`.
- A client on the same machine needs no key, the same way the dashboard needs no token there.
- A client on another device needs a named MCP key. It reaches the endpoint through the gateway, so only while Remote mode is on.
- The Settings page gains an MCP keys section, on the machine running the app only. There you create a named key, shown once and stored only as a hash. You can revoke it on its own, and the list shows when it was last used.
- An MCP key opens `/api/mcp` only, never another `/api` route. It stands in for device pairing for MCP clients. Pairing stays as it is for terminals.
- `/api/mcp` does not need the `X-Requested-With` header. It refuses any request that carries an `Origin` header or that is not JSON, so a web page in a browser still cannot call it.
- The backend's startup message prints the copy's MCP address and the matching `claude mcp add` command.

## Capabilities

### New Capabilities

- `mcp-server`: the MCP endpoint each copy serves, its read-only tools, who may call it, the MCP keys and the startup hint.

### Modified Capabilities

- `network-access`: the access-token requirement gains the MCP key as a third exception, a credential for `/api/mcp` only. How `/api/mcp` refuses browser pages without the custom header is specified in `mcp-server`.
- `dashboard-settings`: the Settings page gains an MCP keys section.

## Impact

- **Backend.** This adds a new `mcp` router (or module) mounted at `/api/mcp`, a key store beside `devices.json`, a key service, local-only key routes, and changes to `api/app/core/security.py` and the startup banner. The tools call the existing services (`transcript_service`, `session_service`, `project_service`, `overview_service`, the live snapshot). Reading messages needs a new paged reader over a session's transcript file.
- **Frontend.** This adds an MCP keys section on `SettingsPage`, with API client calls for listing, creating and revoking keys.
- **Dependencies.** This adds the `mcp` Python SDK to `api/requirements.txt`.
- **Gateway.** There is no config change, because `/api/` already proxies to the backend. A client on another device has to trust the gateway's self-signed certificate. That is documented, not automated.
- **Docs.** New or updated pages are needed in `wiki/Backend/` (security, API routes, a new MCP page), `wiki/Frontend/` (settings) and the glossary entry for the MCP key.
