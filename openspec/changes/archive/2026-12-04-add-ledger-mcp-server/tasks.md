# Tasks

## 1. Dependency and endpoint scaffold

- [x] 1.1 Add the `mcp` SDK to `api/requirements.txt` with a pinned minor range, install it into the worktree's `api/.venv`, and verify `python -c "from mcp.server.mcpserver import MCPServer"` succeeds there (the 2.x line, where FastMCP is named MCPServer)
- [x] 1.2 Create `api/app/mcp/server.py` with an `MCPServer` whose streamable HTTP app is stateless and JSON-response, mounted at `/api/mcp` in `create_app`, its session manager run inside `lifespan`. Register `app.mcp` in the layer rules `api/tests/test_layers.py` enforces. Verify with a test in `api/tests/test_mcp_endpoint.py` that a local `initialize` and `tools/list` succeed through `TestClient` and that `test_layers.py` passes

## 2. Read-only tools over the existing services

- [x] 2.1 Add `list_projects`, `list_sessions`, `get_session`, `get_overview` and `list_live_sessions` in `api/app/mcp/tools.py`, each calling the service its route calls and shaping output with the existing `schemas` helpers. Validate session ids with the `SessionId` pattern and cap `limit` at 200. Verify with tests in `api/tests/test_mcp_tools.py` on fixture data: each tool's output equals the matching route's JSON, a project-plus-branch filter returns only matching sessions with the right total, limit 201 errors, and a malformed or unknown id errors without reading a file
- [x] 2.2 Verify with a test that the tool list holds exactly these six tools and that none of them changes state (calling each leaves the snapshot and the stores unchanged)

## 3. Message reader

- [x] 3.1 Add the pure parser `api/app/domain/transcript_messages.py`. By default it keeps the user's typed text and Claude's text blocks. With the flag it also keeps `tool_use` and `tool_result` blocks. It always drops thinking, system and meta entries, skips unknown types, and caps each text, input or result at 20,000 characters with `truncated: true`. Verify with `api/tests/domain/test_transcript_messages.py` over fixture JSONL lines covering each entry and block type
- [x] 3.2 Add `api/app/services/message_service.py`. It finds the transcript through `session_service`'s record of the session, never a client path, streams it, and pages by offset and limit (max 200) with `has_more`. Errors cover an unknown session and a missing transcript file. Add the `read_messages` tool. Verify with tests on a fixture transcript under `.scratch/` or `tmp_path`: default read excludes tool activity, the flag includes calls and results in order, paging and `has_more` are correct, and a removed file gives the "no longer available" error

## 4. MCP keys

- [x] 4.1 Add `api/app/repositories/mcp_key_store.py`, storing `{id, name, hash, created_at, last_used}` in `.ledger/mcp-keys.json` (or `LEDGER_MCP_KEYS_PATH`) via `write_json_atomic`. Verify with `api/tests/repositories/test_mcp_key_store.py` that a save, load and remove round-trips, and that the file holds no key value
- [x] 4.2 Add `api/app/services/mcp_key_service.py` with create (`lk_` + 256 random bits, returned once; names non-empty and unique), list (no hashes or values), revoke, and `resolve`, which compares hashes with `compare_digest` and throttles `last_used` writes to once a minute. Verify with service tests: a revoked key stops resolving at once, a duplicate name is refused, and `last_used` updates
- [x] 4.3 Add `api/app/routers/mcp_keys.py` (`GET`/`POST /api/mcp-keys`, `DELETE /api/mcp-keys/{id}`), local only (403 otherwise, whatever the credential), and register it. Verify with `api/tests/test_mcp_key_routes.py`: local create, list and revoke work, and a non-local request with the token, a device credential or an MCP key gets 403

## 5. Access rules at the middleware

- [x] 5.1 Give `SecurityMiddleware` a key-resolver callable and a branch for `/api/mcp`. It refuses any `Origin` header and any non-JSON `POST`, keeps the loopback-`Host` rule for local requests, and lets a non-local request through only with Remote mode on and a bearer value that resolves to a key (the access token is not accepted). It skips the `X-Requested-With` check there only. Wire the resolver in `create_app`. Verify with tests in `api/tests/core/` or `test_mcp_endpoint.py`:
  - local with no key is served
  - local with a non-loopback `Host` gets 403
  - remote with a valid key is served while Remote mode is on, and gets 401 while it is off
  - remote with the access token gets 401
  - a revoked key gets 401
  - a request with an `Origin` header gets 403
  - a `text/plain` `POST` gets 403
  - a valid key on `GET /api/transcripts` gets 401
  - a valid key on `POST /api/terminals/{id}/ticket` is refused
- [x] 5.2 Update `wiki/contributing/backend/Security.md` (the MCP key as a path-scoped credential, the browser guard) and `wiki/contributing/backend/API-Routes.md` (`/api/mcp`, `/api/mcp-keys`). Add an "MCP key" entry to `wiki/Glossary.md`. Verify `python scripts/check_docs.py` passes

## 6. Startup hint

- [x] 6.1 Extend `build_banner` with `backend_port` and `stable` and print the MCP address and `claude mcp add --transport http ledger|ledger-dev http://localhost:<port>/api/mcp`, with no key. Update its caller. Verify with banner tests for a stable copy on 8501 and a dev copy on 8510

## 7. Settings page: MCP keys

- [x] 7.1 Add `mcpKeys` list, create and revoke calls and query hooks in `web/src/api/` (types in `types.ts`), sending the CSRF header like the other mutations. Verify with tests in `queries.test.tsx` against a mocked fetch
- [x] 7.2 Add the "MCP keys" section to `SettingsPage`. It lists name, created time and last used ("never"). It has a name field and a create button, which refuses an empty or duplicate name with a message. Revoke goes through `ConfirmDialog`. A one-time dialog shows the key, a copy button, the network `claude mcp add` command (gateway address plus `--header "Authorization: Bearer <key>"`), a "won't be shown again" note and a "network use needs Remote mode on" note. Verify with tests in `SettingsPage.test.tsx` for listing, creating, the one-time dialog, the dismissed key not being retrievable, and revoke after confirming. Then run `npm run build`
- [x] 7.3 Update `wiki/Frontend/` settings coverage (the page that documents `SettingsPage`) with the MCP keys section. Verify `python scripts/check_docs.py` passes

## 8. MCP docs pages

- [x] 8.1 Add the contributor page `wiki/contributing/backend/MCP-Server.md`: how the endpoint is mounted, the tools and the services each one calls, the message reader's filtering and caps, and the key store. Link it from the Backend list in `wiki/Home.md` and add a row to the CLAUDE.md routing table. Verify `python scripts/check_docs.py` passes and CLAUDE.md stays under 8 KB
- [x] 8.2 Add the user walkthrough `wiki/User-Guide/MCP-Server.md`, in the style of the other user guide pages (a "Before you begin" list, then numbered steps per task). It covers:
  - connecting Claude Code on this PC, using the command the startup message prints, with no key, for the stable copy (`ledger`) and a dev copy (`ledger-dev`)
  - checking that it works (`/mcp` in Claude Code lists the server and its tools)
  - connecting Claude Code on another device: create a key in Settings, turn on Remote mode, trust the gateway certificate with `NODE_EXTRA_CA_CERTS`, then run the command from the key dialog
  - what you can ask, with example questions mapped to the six tools, including reading messages with and without tool results
  - revoking a key
  - troubleshooting: 401 with Remote mode off, a revoked key or the access token used instead of a key; a certificate error; the wrong copy's port

  Link it from the User guide list in `wiki/Home.md` and from `wiki/_Sidebar.md`. Add a short pointer to it from `wiki/User-Guide/Settings.md` (MCP keys section) and `wiki/User-Guide/Remote-Access.md`. Verify `python scripts/check_docs.py` passes

## 9. Integration check

- [x] 9.1 Run the full suites one at a time: `cd api; pytest`, `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`, and `python scripts/check_docs.py`. Verify every command exits 0

## Workflow follow-up

- Run `openspec validate add-ledger-mcp-server --strict` before archiving.
- Archive the change once reviewed, after the wiki pages above match the shipped behavior.
