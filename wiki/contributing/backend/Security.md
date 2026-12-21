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
- `POST /api/sessions/{id}/focus-terminal`
- both `/api/settings` routes (read and save)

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

A non-local device may make three kinds of request without the access token as the bearer header. (`/api/mcp` is different: it takes an MCP key instead, see [The MCP endpoint](#the-mcp-endpoint).) The first is a **file-drop download link**: `GET /api/files/download/<ticket>`. `security.py` only matches that path shape (`_DOWNLOAD_LINK`, GET only).

The route redeems the ticket, which is single-use, 60 seconds and one file. The route still refuses while Remote mode is off. So the ticket, not the middleware, is the credential.

A browser download cannot carry the bearer header, which is why this exists. See [API routes](API-Routes.md).

### The built page

The second is the page itself. A `GET` or `HEAD` for any path outside `/api` needs no token, whether it comes from this machine or another device. The page is only static files, with no data in it. Its script is what attaches the token to API calls, so a device has to get the page before it can sign in. A dev copy serves no page, so there such a request is a plain 404.

The other checks still apply. A local page request must name a loopback `Host`, or it gets a 403. A `POST`, `PUT` or `DELETE` to a page path gets no exemption: a non-local one without the token is a 401, and one without the `X-Requested-With` header is a 403. `/api` itself and every path under it, including one no route serves, still needs the token. `GET` and `HEAD` are the safe methods, so neither needs the `X-Requested-With` header. See [API routes](API-Routes.md) for how the page is served.

### The terminal WebSocket

The third is the one WebSocket the app serves, `/api/terminals/<id>/ws`. Every other WebSocket path is closed with code 1008 before it is accepted, as before. A browser cannot set headers on a WebSocket, so the middleware only matches the path shape (`_TERMINAL_SOCKET`) and the route checks the credential, a ticket in the `ticket` query parameter.

The middleware still applies two rules. A local connection must name a loopback `Host`. A non-local connection is refused while there is no access token, that is while Remote mode is off. The route then does the rest:

- It refuses unless the `Origin` header's host equals the `Host` header, so a page on another site cannot use a leaked ticket.
- It redeems the ticket, which is single use, 30 seconds, and bound to the session id and to the device id or `local`. A reused, expired, missing or other-session ticket closes with 1008 before any output.
- A ticket bound to `local` also needs the connection itself to be local, and a device ticket needs Remote mode ready.

The socket carries JSON text frames, not terminal bytes. Out: `event`, `status`, `cleared`, `closed`, `error`, `sent` and `exit` (`status` and `exit` also carry `ended_by` and `crash_tool`, which are session facts, not secrets). In: `send` (the text is at most 100 KB; an optional `id` of 1 to 64 letters, digits, `-` or `_` is checked too, and the host's `sent` acknowledgement and any `error` for that send carry it back to the sender only; the id is a client-chosen label, not a secret) and `set_mode`, whose mode is limited to `default`, `acceptEdits`, `plan` and `bypassPermissions`. The session host checks every inbound frame against its schema and refuses the rest, so an `interrupt` frame is refused too: there is no such frame. The backend relay passes frames between the viewer and the host unchanged, with one check: `bypassPermissions` ("Ask nothing", which skips every question) is accepted only from a viewer on the PC. A paired device gets an `error` frame and the session keeps its mode. Sessions start with `--allow-dangerously-skip-permissions` so they can switch into it later. The PreToolUse guard still runs in that mode, so tool calls outside the project are still refused. The ticket, `Origin`, pairing and Remote gates above are unchanged.

The host sends a permission prompt's tool input to the backend only when `backend_url` is an `http://` loopback URL with an explicit port, so the input never leaves the machine. Logs never hold message text, tool input or answers.

`POST /api/terminals/{id}/ticket` issues the ticket through the normal HTTP checks: the token, the CSRF header and, for another device, a device credential. See [API routes](API-Routes.md).

### Closing connections

`deps.terminal_connections` (a `ConnectionRegistry` in `api/app/domain/terminal_connections.py`) lists the open terminal connections with their device ids. `deps.end_remote_session` closes every non-local one, and a revoke closes that device's (`terminal_service.connect_device_events` hooks `device_service.on_revoke`). A closed viewer first gets a text frame `{"type": "closed", "reason": ...}`. Ending connections never ends the portal session, which keeps running in the session host.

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

Creating, listing and revoking keys is `/api/mcp-keys`, which calls `is_local` in the route and refuses anything non-local with 403. So a token, a device credential or an MCP key never decides who holds a key; only the PC does. See [API routes](API-Routes.md#mcp-keys).

## Device pairing

The token alone is not enough for terminal access from another device. A device must also be paired, and must prove it holds its key. The code is `api/app/domain/device_pairing.py` (rules), `api/app/repositories/device_store.py` (the file), `api/app/services/device_service.py` and `api/app/routers/devices.py`.

### The key and the short code

The browser makes an ECDSA P-256 key pair and sends only the public key, as a JWK (`kty: "EC"`, `crv: "P-256"`, `x`, `y`). The server rejects any other type or curve, a point off the curve, and any JWK carrying a private `d` member.

The short code is the first 6 characters of the unpadded, uppercase base32 (RFC 4648) of the SHA-256 of the uncompressed point bytes `0x04 || x || y`. The coordinates are the base64url-decoded `x` and `y`, 32 bytes each. That is the byte string `crypto.subtle.exportKey("raw", publicKey)` returns, so the phone computes the same code from its own key and the PC computes it from the request.

### Pairing

A device posts its name and public key to `POST /api/devices/pair-requests`. That needs the token like any non-local request. The request lives in memory for ten minutes and the device polls it until it is `approved` (it then gets its `device_id`) or `rejected`.

Only a local request can approve or reject. A valid token or device credential does not change that: the route answers 403. An approval stores `{id, name, public_key_jwk, paired_at, last_seen}` in `api/.ledger/devices.json` (or `LEDGER_DEVICES_PATH`), written with `write_json_atomic`. Only public keys are stored, so pairings survive a restart and Remote mode turning off and on. Each pairing step is logged by request or device ID, and the short code is never logged (see the [Devices events](Logging.md#devices)).

### Proving a device

`GET /api/devices/challenge` returns `{nonce, expires_at}`. The nonce is single use and lasts 60 seconds. The device signs the nonce string's UTF-8 bytes with ECDSA P-256 and SHA-256, and posts `{device_id, nonce, signature}` to `POST /api/devices/proof`. The signature is base64url of WebCrypto's raw 64-byte `r || s`, not DER; the server converts it before verifying with the `cryptography` package.

The nonce is used up whether or not the signature verifies. Every failure (unknown device, expired or reused nonce, bad signature) is the same 403. Success returns `{credential, expires_at}`: a random value held in memory for one hour. It stops working when the device is revoked or Remote mode turns off (`deps.end_remote_session` clears every credential).

A request carries the credential in the `x-ledger-device` header. `device_service.resolve_credential(header)` returns the device id, or `None`, and updates that device's `last_seen`. Local requests need no device.

### Revoking

The PC may revoke any device. A device may revoke only itself, proven by its credential; revoking another is 403. A revoke removes the stored device, drops its credentials and calls the listeners added with `device_service.on_revoke`, which is where terminal connections get closed.

## Flagged issues stay on this PC

The routes that save or act on a flagged issue (`POST /api/issues`, `PATCH /api/issues/{id}`, `/draft`, `/start-session`, `/write`, `/sessions`) check `is_local` in the route and answer 403 to another device even with a valid token. Starting a session and writing a GitHub issue use the PC's terminals and its signed-in `gh`, so they are never remote. The folder always comes from a start target id the server offered, never from the request body (`extra="forbid"` refuses a `path`). See [API routes](API-Routes.md).
