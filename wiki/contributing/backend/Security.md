# Backend: security

This page explains how the backend decides who may call it: what counts as a local request, how the access token works, and which routes refuse a remote device. The access token is defined in the [Glossary](../../Glossary.md#access-token).

> Requirements live in `openspec/specs/network-access/spec.md`. This page describes how the code meets them, not what it must do.

## The middleware

`api/app/core/security.py` is one ASGI middleware that gates every request. Its requirements are the `network-access` spec.

Every refusal also leaves a short reason code (such as `no_token` or `bad_host`) in the request scope, which the access line logs without the credential that was presented. See [Backend: logging](Logging.md#refusal-reasons).

## What counts as local

### The test

A request is **local** only when both of these hold:

- `request.client.host` is loopback: `127.0.0.1`, `::1` or `::ffff:127.0.0.1`.
- It carries none of `Forwarded`, `X-Forwarded-For` or `X-Real-IP`.

So a tunnel or reverse proxy on the same machine is treated as remote, not silently trusted.

### The Host header

A local request must still present `Host: localhost`, `127.0.0.1` or `[::1]`, with any port. Otherwise it gets a 403. This stops a public DNS name that resolves to 127.0.0.1 from reaching the app unauthenticated.

### `is_local(request)`

The middleware's locality test is also exported as `is_local(request)`. It is what makes some things stricter than "has the token".

These routes call it and refuse a non-local request with 403, regardless of any token:

- both `DELETE` routes
- `POST /api/remote-mode`
- `POST /api/sessions/{id}/decisions`
- both `/api/settings` routes (read and save)
- the message flag write: `POST /api/sessions/{id}/message-flags`
- every checkpoint flag write: `POST /api/sessions/{id}/checkpoint-flags` and `PATCH /api/checkpoint-flags/{id}`
- every follow-up write: `POST /api/follow-ups`, `POST /api/follow-ups/draft`, and the `link`, `done`, `reopen`, `undo`, `restore` and `github-issue` routes under `/api/follow-ups/{id}`
- the linked issue writes: `POST /api/issue-links/read`, `POST /api/follow-ups/{id}/issues`, `DELETE /api/follow-ups/{id}/issues/{issue_id}` and `POST /api/follow-ups/{id}/issues/{issue_id}/restore`
- the check of linked issues, `POST /api/follow-ups/{id}/check-issues`, because it uses the PC's signed-in `gh` and `glab`
- the handover writes: `POST /api/sessions/{id}/handover` and `POST /api/sessions/{id}/handover/follow-up`
- every note write: `POST /api/notes`, `PATCH` or `DELETE /api/notes/{id}`, and `POST /api/notes/{id}/done` and `/snooze`
- every estimate and run route of a Claude action: the `estimate` and `summarise` routes under `/api/sessions/{id}/checkpoints`, the `estimate` and `write` routes under `/api/sessions/{id}/handover`, and `/api/progress-report/summarise-missing` with its `/estimate`. They answer 403 "Only on the PC the Ledger runs on." and start nothing, because a run spends the user's Claude plan

So a remote device can read. With Remote mode on, it can also answer prompts. It can never delete, flip Remote mode or see settings.

`GET /api/meta` reports the result back as `is_local`, so the frontend can hide those controls up front. The route-level check is the actual security boundary. Hiding the buttons is only UX.

## What a non-local request needs

### The access token

Every non-local request needs the access token as `Authorization: Bearer <token>`. The comparison uses `hmac.compare_digest`. Without it the request gets a 401, with a message pointing back at the sign-in code.

There is no `?token=` query handling or cookie on the API side at all. Turning a sign-in link's `?token=` into that header is entirely the frontend's job. See [Frontend API layer](../frontend/Api-Layer.md).

### The `X-Requested-With` header

Every request that is not a `GET` or `HEAD` additionally needs an `X-Requested-With: ledger` header. A page on another origin cannot add that header without a CORS preflight. There is no `CORSMiddleware` at all now, so that preflight always fails.

So that header is what stops a blind cross-site `POST` or `DELETE`, even from a page that could otherwise read the API.

## The token's life

The token belongs to one Remote mode session. It lives only in memory (`deps.access_token`).

`RemoteGateway` calls `deps.issue_token` as it leaves off for starting. `deps.issue_token` uses `security.new_token()`, which is `secrets.token_urlsafe(32)`.

`RemoteGateway` calls `deps.end_remote_session` on every way back to off, before the Docker teardown. Those ways are the switch, the expiry of the saved Remote mode duration (8 hours until set) and a failed start.

A second "turn on" while starting or ready keeps the same token.

While the token is `None` (Remote mode off, or the backend just started), every non-local request gets a 401. That holds even if the gateway container were left running.

## The requests that need no token

A non-local device may make two kinds of request without the access token as the bearer header. (`/api/mcp` is different: it takes an MCP key instead, see [The MCP endpoint](#the-mcp-endpoint).) The first is a **file-drop download link**: `GET /api/files/download/<ticket>`. `security.py` only matches that path shape (`_DOWNLOAD_LINK`, GET only).

The route redeems the ticket, which is single-use, 60 seconds and one file. The route still refuses while Remote mode is off. So the ticket, not the middleware, is the credential.

A browser download cannot carry the bearer header, which is why this exists. See [API routes](API-Routes.md).

### The built page

The second is the page itself. A `GET` or `HEAD` for any path outside `/api` needs no token, whether it comes from this machine or another device. The page is only static files, with no data in it. Its script is what attaches the token to API calls, so a device has to get the page before it can sign in. A dev copy serves no page, so there such a request is a plain 404.

The other checks still apply. A local page request must name a loopback `Host`, or it gets a 403. A `POST`, `PUT` or `DELETE` to a page path gets no exemption: a non-local one without the token is a 401, and one without the `X-Requested-With` header is a 403. `/api` itself and every path under it, including one no route serves, still needs the token. `GET` and `HEAD` are the safe methods, so neither needs the `X-Requested-With` header. See [API routes](API-Routes.md) for how the page is served.

### WebSockets

The backend serves no WebSocket, so the middleware closes every one with code 1008 before it is accepted, and leaves the refusal code `websocket_refused` for the access line.

## The MCP endpoint

`/api/mcp` and every path under it is the one place with its own rules, because it serves MCP clients such as Claude Code, not the browser page. `SecurityMiddleware._check` hands these paths to a separate branch before the token check. The match is exact (`/api/mcp` or `/api/mcp/...`), so `/api/mcp-keys` is an ordinary route with the usual rules. The tools behind it are on the [MCP server](MCP-Server.md) page, and the route is in [API routes](API-Routes.md#mcp).

### The MCP key as a path-scoped credential

A non-local request to this path is served only when two things hold: Remote mode is on (the access token exists) and the bearer value resolves to an MCP key. The middleware takes the resolver as a constructor callable, `resolve_key`, because `core` may not import services. `create_app` passes `mcp_key_service.resolve`. With no resolver given, nothing resolves. When a key is accepted, the middleware also leaves the key's ID in the ASGI scope under `security.MCP_KEY_SCOPE_KEY`, so the tool-call log line can name the client (see [MCP server: logging](MCP-Server.md#logging)). A local caller has no key and a refused request leaves nothing there, and no response changes.

The access token is not accepted here, and an MCP key is accepted nowhere else: sent to any other path it fails the token comparison and gets a 401. A failure here is a 401 with a short message that says an MCP key is needed and Remote mode must be on. The key is checked only after Remote mode is confirmed on, so a refused request does not touch `last_used`.

A local request needs no key. It must still name a loopback `Host`, or it gets a 403.

### The browser guard

Before locality, any caller gets a 403 if the request carries an `Origin` header, or if it is a `POST` whose `Content-Type` is not `application/json`. Parameters such as `; charset=utf-8` are allowed and the check ignores case. A browser always sends `Origin` on a cross-site request, and it can send a cross-site `POST` without a preflight only for a few plain content types. With no CORS middleware the preflight always fails, so requiring JSON does the job `X-Requested-With` does elsewhere. Refusing `Origin` also meets the MCP transport's advice to validate it. <!-- docs-check: ignore -->

For that reason this path skips the `X-Requested-With` check, and only this path. The MCP SDK, running stateless with JSON responses, answers other methods (`GET`, `DELETE`) itself, but they still need the key from a non-local caller and are refused with an `Origin` header.

### Managing keys

Creating, listing and revoking keys is `/api/mcp-keys`, which calls `is_local` in the route and refuses anything non-local with 403. So a token or an MCP key never decides who holds a key; only the PC does. See [API routes](API-Routes.md#mcp-keys).

## One credential for another device

A non-local request needs the access token and nothing else: there is no second credential and no per-device pairing, so a remote device with the token reaches every route it may reach (`api/tests/core/test_security.py` checks that the token alone reaches the data routes). What a remote device may not do is listed under [`is_local(request)`](#is_localrequest) and includes switching auto-approve, which only the PC may do.

## Message text and flag writes

`GET /api/sessions/{id}/messages` returns transcript text, so it takes the same gate as the other session reads: a local request, or a non-local one with the access token. Flag writes never open to a remote device: they check `is_local` in the route and answer 403 even with a valid token, and store nothing. A flag keeps a capped excerpt of the message on this PC, and the server reads that excerpt from the transcript, never from the request.

## Follow-ups change only on this PC

The routes that make or change a follow-up check `is_local` in the route and answer 403 to another device even with a valid token; the reads follow the usual access rules and write nothing. Creating a GitHub issue uses the PC's signed-in `gh`, so it is never remote. The folder always comes from a repo target id the server offered, never from the request body (`extra="forbid"` refuses a `path`). See [API routes](API-Routes.md#follow-ups). `api/tests/test_follow_up_routes.py` walks every follow-up, flag, note, handover and issue link write route and checks that each refuses a remote caller.

## How a pasted link is checked

A linked issue's server and repo end up in an address the page shows and may later be handed to a command-line tool, so a link is taken apart and each part checked (`parse` in `api/app/core/linked_issue.py`). It must be `http` or `https` with no user name or password. The server is ASCII letters, digits, dots and hyphens with an optional port, and each part of the path is ASCII letters, digits, `.`, `_` and `-`. No part may start with `-` or be `.` or `..`, so none can pass for a command-line option or a step up a path. The number is ASCII digits from 1 to 2^31 - 1. The repo read from a project's `origin` passes the same checks.

## Which servers a check contacts

A check of linked issues runs only these commands, as argument lists and never through a shell (`api/app/infra/issue_cli.py`):

- `gh api --hostname github.com repos/<owner>/<repo>/issues/<n>`
- `glab auth status --hostname <server>`, once for each server in a check
- `glab api --hostname <server> projects/<path>/issues/<n>`, with the path's `/` written as `%2F`

GitHub means github.com only, and an issue on another GitHub server runs nothing. A pasted link can name any server, so a GitLab server gets an issue request only after `glab auth status` for it succeeded in the same check. For a server `glab` has no sign-in for, that command contacts nothing. Assumed: this is read from the source of `glab`, and no run against a real server checked it.

`glab` runs without `GITLAB_TOKEN`, `GITLAB_ACCESS_TOKEN`, `OAUTH_TOKEN`, `CI_JOB_TOKEN`, `GITLAB_HOST`, `GITLAB_URI`, `GL_HOST`, `GITLAB_API_HOST`, `GITLAB_REPO` and `GITLAB_SUBFOLDER`, so only the sign-in stored for that very server can be used. `gh` keeps its environment except `GH_HOST` and `GH_REPO`. Both run with prompts, colour, telemetry and update notices off, and in the root of the drive, so that no repo's settings apply.

A server's answer is not trusted: anything but a JSON object with a known state, the number asked for and a text title is a failure. A tool's error text is read only to name the kind of failure, and is never logged, stored or returned.
