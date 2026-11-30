# Design

## Context

See `proposal.md` for why, and the three spec deltas for what must hold. This section covers only the current state that shapes the approach.

- **No WebSockets yet.** `SecurityMiddleware` in `api/app/core/security.py` closes every WebSocket with code 1008. The gateway (`gateway/nginx.conf.template`) has no upgrade headers. `uvicorn` is installed without a WebSocket library.
- **Auth model.** A request is local when it comes from loopback with no forwarding header. Otherwise it needs the bearer token, which exists only while Remote mode is on (`deps.access_token`). State-changing requests need `x-requested-with: ledger`. The one tokenless route is a file-drop download ticket, matched by path shape in the middleware and redeemed by its route. That is the pattern to copy for terminal tickets.
- **Projects and worktrees.** `project_service.list_projects()` lists the projects from Claude Code's `~/.claude.json`. `core/worktrees.py` recognises worktree folders (`.claude/worktrees` plus the user's configured folders from `settings_service.get_worktree_folders()`).
- **Testing seams.** `RemoteGateway` keeps everything that touches the machine behind a `System` object that tests replace with a fake. `infra/no_window.py` provides the flag that stops spawned processes from opening console windows.
- **Platform.** Windows only, like the rest of the app's process handling.

## Goals / Non-Goals

**Goals:**

- One session host process that owns every portal terminal and outlives backend restarts and `--reload`.
- All terminal traffic passes through the backend, so the existing local/remote and token checks stay the only gate.
- Every machine-touching part (pseudo-terminal, process spawn, host discovery) sits behind a seam that tests fake.

**Non-Goals:**

- Attaching to sessions started in the user's own terminal.
- Creating worktrees from the portal. Claude can do that inside a session.
- Start options such as model, permission mode or resume. A session is always plain `claude`.
- Per-viewer input control or read-only viewers. Every authorized viewer can type.
- Running on macOS or Linux.

## Decisions

### A separate session host process, started on demand

The host is `python -m app.terminal_host`, run with the `api/.venv` interpreter. The backend starts it when the first terminal request arrives and it isn't already running. It is started detached and with `NO_WINDOW`, so it isn't tied to the backend's lifetime or its console. On start it binds a free loopback port and writes `api/.ledger/terminal-host.json` with `{port, secret, pid}`. The backend reads that file to find it and sends the secret on every connection. A restarted backend finds the running host the same way.

The host stays running while it has sessions and exits ten minutes after its last session ends.

Alternatives considered:

- **In the backend process.** Rejected because every backend restart, and every `--reload` in dev mode, would kill all sessions.
- **A Windows service or scheduled task.** Rejected because it needs an admin install step and more to clean up. On-demand start needs nothing installed.

### ConPTY through `pywinpty`

`claude` is a full-screen terminal program and needs a real terminal, not pipes. `pywinpty` wraps Windows ConPTY (the Windows pseudo-terminal) and is the library Jupyter's terminals use on Windows. The host keeps a `PtyBackend` seam so tests use a fake terminal.

Ending a session first asks Claude to quit as a user would: Ctrl-C (clears a half-typed prompt or stops a running turn), then `/exit` and Enter, each a moment apart. Claude then shuts down cleanly, closes its own child processes and finishes its session the normal way, so the Live list drops it and it can be resumed later. Only if Claude still runs after 10 seconds does the host kill the whole process tree (`taskkill /T /F` on the root process id). Closing the pseudo-terminal alone can leave Claude's child processes running. The host does the same for every session when it stops.

### Launch command

The host runs `claude --session-id <uuid> --settings <file>` with the target folder as the working directory and the backend's environment. It finds `claude` on `PATH` when it starts.

- `--session-id` gives the host the Claude session id up front. The Live list item and the terminal can then be matched exactly, with no guessing by folder and start time.
- `--settings` points at a per-session file in `api/.ledger/terminals/<id>.settings.json` that adds only the guard hook. The user's own settings still load, so skills, rules, memories and the relay hook all apply.

Both flags are assumed and get checked first, in task 1.1. If `--settings` is missing, the fallback is to set the hook through a project-local settings file, which would leave a file in the user's repo. The task stops and reports that instead of choosing it silently.

### Wire protocol

There are two hops: browser to backend, and backend to host. Both use the same messages, so the backend relays without changing them.

- **Output, host to client:** binary WebSocket frames holding the raw terminal bytes.
- **Control, client to host:** JSON text frames: `{type: "input", data}` and `{type: "resize", cols, rows}`.
- **Status, host to client:** JSON text frames: `{type: "exit", code, ended_at}` and `{type: "closed", reason}`, the latter when the server closes a viewer, for example after a revoke or Remote mode turning off.

A new viewer first gets the session's replay buffer, then live output. The buffer holds the last 256 KB of raw output. After the buffer, the host sends a resize to the viewer's size, which makes Claude redraw the screen fully. A session has one size, so when viewers have different sizes the device in use sets it: a viewer sends its size when it opens, when its terminal is focused and before each keystroke. The host skips a size that hasn't changed, except a viewer's first resize, which makes Claude redraw after the replay. Simple, and in practice one person types at a time, so the PC gets its own size back as soon as it is used again.

### Start targets

`GET /api/terminals/targets` returns each listed project whose folder exists, plus each worktree inside it. A worktree is any direct child of a recognised worktree folder that holds a `.git` file. That covers both `.trees/` and `.claude/worktrees/` without running git.

A listed project whose path is itself a worktree (`parse_worktree` returns a match) is shown under its parent repo, not separately.

Each target's id is the first 16 hex characters of the SHA-256 of its normalised path. The start route recomputes the list and looks the id up, so a stale or made-up id finds nothing.

Each target also carries its **guard root**: the project folder, or for a worktree, the project that holds it. A worktree session can therefore edit the main checkout and its sibling worktrees. That matches "the project folder, its worktrees and subfolders" in the spec.

### The guard hook

The guard is a standard-library Python script, `api/app/terminal_guard.py`. It runs as `"<api/.venv python>" -I "<absolute script path>"`, so its startup time is small and it imports nothing from the app. Its root comes from the `LEDGER_TERMINAL_ROOT` environment variable, which the host sets for that session only.

It is a `PreToolUse` hook (one that runs before each tool call) matching `Read|Edit|Write|MultiEdit|NotebookEdit|Glob|Grep|Bash|PowerShell`:

- **File tools.** It resolves `file_path`, `notebook_path` or `path` against the session's working directory and denies the call if the result is outside the root.
- **Shell tools.** It splits the command into words. Any word that looks like a path, meaning a drive letter, a UNC path (`\\server\share`), a leading `~` or `/`, or one containing `..`, is resolved the same way. If any lands outside the root, the call is denied.
- **Unreadable input.** It allows the call. The guard catches mistakes; Claude Code's normal permission prompts still apply to everything it lets through.

A deny returns `permissionDecision: "deny"` with a reason naming the root, so Claude sees why.

### Device pairing and proofs

- **The key.** The browser creates an ECDSA P-256 key pair with WebCrypto, marked non-extractable so the page can't read the private key. It keeps the key in IndexedDB. WebCrypto needs a secure origin; the gateway is HTTPS and the PC uses `localhost`, so both qualify.
- **Short code.** The first 6 characters, in base32, of the SHA-256 of the public key. The phone and the PC each work it out from the key themselves, so a swapped key shows a different code.
- **Store.** `api/.ledger/devices.json` holds `{id, name, public_key_jwk, paired_at, last_seen}`, written with `write_json_atomic`. Pending pairing requests are memory only, with a ten-minute lifetime.
- **Proof.** `GET /api/devices/challenge` returns a single-use nonce that lasts 60 seconds. The device signs it and posts `{device_id, nonce, signature}` to `POST /api/devices/proof`. The answer is a random device credential, memory only, valid for one hour or until Remote mode turns off. Terminal routes read it from the `x-ledger-device` header. Signature checks use the `cryptography` package, because the Python standard library has no ECDSA.
- **Local requests.** No device is needed, which matches how local requests work everywhere else.

Alternatives considered:

- **Passkeys (WebAuthn).** Rejected because they need a domain name, and the gateway serves a self-signed certificate on a bare LAN address.
- **A long-lived device secret in `localStorage`.** Rejected because page script can read it, so a copied secret plus the token would be enough again.

### WebSocket access

`SecurityMiddleware` lets a WebSocket through only when its path matches `/api/terminals/<id>/ws`. Every other WebSocket is still closed with 1008, as today.

The route redeems a `ticket` query parameter. `POST /api/terminals/{id}/ticket` issues the ticket: single use, 30 seconds, bound to the session id and the device id, or to `local`. That POST goes through the normal HTTP checks: token, CSRF header and device credential.

The route also checks that the `Origin` header's host matches the `Host` header, which stops a page on another site from opening a connection with a leaked ticket. A local WebSocket still needs a loopback `Host`, as local HTTP does.

The backend keeps a registry of open terminal connections with their device ids. Remote mode turning off (`deps.end_remote_session`) closes every non-local connection. A revoke closes that device's.

### API surface

All routes live in `routers/terminals.py` and `routers/devices.py`:

- `GET /api/terminals/targets`, `GET /api/terminals`, `POST /api/terminals` with `{target_id}` (409 at the limit of four), `DELETE /api/terminals/{id}`, `POST /api/terminals/{id}/ticket`, and the WebSocket `/api/terminals/{id}/ws`.
- `POST /api/devices/pair-requests`, `GET /api/devices/pair-requests/{id}` (the device polls this), `POST /api/devices/pair-requests/{id}/approve` and `/reject` (local only), `GET /api/devices`, `DELETE /api/devices/{id}` (local, or the device itself), `GET /api/devices/challenge`, and `POST /api/devices/proof`.
- `/api/live` items gain `terminal_id` when a portal session runs them. The control view uses it to show the open-terminal button.

### Frontend

- **A "Terminals" nav entry** (`/terminals`) lists portal sessions and has a Start button that opens a target picker.
- **The terminal view** (`/terminals/:id`) mounts xterm.js with the fit add-on, which sizes the terminal to its container. Phones get a row of extra keys: Esc, Tab, Ctrl-C and the arrows.
- **A Devices tab** (`/terminals/devices`) shows the device list and pending requests. Approve and reject appear only on the PC. On another device it shows the pairing flow or a "remove this device" button.
- **Proofs** come from a small `deviceAuth` module in `web/src/api/`. It holds the device credential in memory, refreshes it before it expires, and adds the header to terminal requests.

## Risks / Trade-offs

- [The guard can be got around, for example by a script file that opens other folders] → The specs and the wiki call it a mistake guard, not a boundary. The boundary for a stolen token is device pairing.
- [A compromised paired device gets the user's full account] → Accepted, as with any remote-desktop tool. The user can revoke it from the PC, and the list shows last seen and what it has open.
- [`pywinpty` has no wheel for the venv's Python version] → Task 1.1 checks the install first. A missing wheel stops the change before any code depends on it.
- [The host is left running with no sessions] → It exits ten minutes after its last session. `Stop-Ledger.ps1` also stops it using the pid in `terminal-host.json`.
- [Replaying raw bytes can redraw a full-screen program badly] → The resize after the replay makes Claude repaint fully.
- [The relay hook's prompts and the terminal compete] → No change from today: whichever answers first wins. The browser terminal simply counts as the terminal.
- [A portal session has no window on the PC] → The PC's own browser can always open it, Remote mode or not.

## Migration Plan

Nothing to migrate. The feature is additive and starts unused: no devices are paired and no host runs until the first terminal request. To roll back, remove the routes and the nav entry, then delete `api/.ledger/devices.json` and `api/.ledger/terminals/`.

## Open Questions

- Should the extra-keys row on phones also have Shift-Tab, for switching Claude's permission mode? This can be decided while building the terminal view.
