# Tasks

## 1. Check the assumptions and add dependencies

- [x] 1.1 Check the installed `claude` CLI: run `claude --help` and confirm it lists `--settings` and `--session-id`. If either is missing, stop and report it rather than picking a fallback (see design, "Launch command"). Verify by recording the CLI version and the two flag lines in the task notes.
  - Notes: `claude --version` is 2.1.330 (Claude Code). Help lists `--session-id <uuid>  Use a specific session ID for the` and `--settings <file-or-json>  Settings file or JSON string to load`.
- [x] 1.2 Add `pywinpty`, `websockets` and `cryptography` to `api/requirements.txt` and install them into `api/.venv`. Verify `api\.venv\Scripts\python.exe -c "import winpty, websockets, cryptography"` exits 0. If `pywinpty` has no wheel for the venv's Python, stop and report it.
- [x] 1.3 Add `@xterm/xterm` and `@xterm/addon-fit` to `web/package.json` with `npm install` in `web/`. Verify `npm run build` in `web/` still passes.

## 2. Start targets and the guard hook

- [x] 2.1 Add a start-target resolver in `api/app/domain/` (pure) with its service in `api/app/services/`. It lists the existing project folders and their worktrees (direct children of recognised worktree folders that hold a `.git` file), folds worktree-path projects under their parent, and gives each target an id (16 hex characters of SHA-256 of the normalised path) and a guard root (design, "Start targets"). Verify with tests under `api/tests/domain/` and `api/tests/services/` using mock folders under `.scratch/`: a worktree is listed, a missing folder is skipped, an unknown id resolves to nothing, and a worktree's guard root is its project.
- [x] 2.2 Add `api/app/terminal_guard.py`, the standard-library `PreToolUse` guard (design, "The guard hook"). Verify with tests feeding hook JSON on stdin: a read outside the root is denied with a reason, `cd ../..` in Bash is denied, an edit in a sibling worktree is allowed, and unreadable input is allowed.
  - Notes: the guard also treats short or all-uppercase `/x` words as Windows switches, `/dev/null` and `NUL` as discard targets, and `/c/...` as a Git Bash drive path. Known gap: a bare `cd /c` reads as a switch and is not refused.
- [x] 2.3 Document the targets and the guard in `wiki/Backend/Live-Sessions-And-Prompts.md` (new "Portal terminals" section) and add "portal session", "session host", "guard hook" and "paired device" to `wiki/Glossary.md`. Verify `python scripts/check_docs.py` passes.

## 3. Session host

- [x] 3.1 Add the host package `api/app/terminal_host/` with a `PtyBackend` seam (the real one on `pywinpty`, a fake for tests). It handles session start with `claude --session-id <uuid> --settings <file>` and `LEDGER_TERMINAL_ROOT`, the per-session settings file under `api/.ledger/terminals/`, a 256 KB replay buffer, fan-out to several viewers, resize, process-tree kill on end, keeping exited sessions for ten minutes, the limit of four, and exiting ten minutes after the last session. Every subprocess call passes `NO_WINDOW`. Verify with tests on the fake backend: replay-then-live order, two viewers both see output, the fifth start is refused, end marks the session exited, and `api/tests/test_no_window_guard.py` still passes.
- [x] 3.2 Add the host's loopback WebSocket server, which writes `api/.ledger/terminal-host.json` with `{port, secret, pid}` and refuses connections without the secret. Add the backend-side client in `api/app/infra/` that finds a running host or starts one detached (design, "A separate session host process"). Verify with tests: a connection without the secret is refused, a second backend client finds the running host from the file, and a stale file (dead pid) leads to a fresh start. Use a fake spawner; tests never start a real `claude`.
  - Notes: the control channel also answers `bad_request` for malformed messages, and attaching to an unknown session is refused with 404 before the handshake. A real `pywinpty` and `claude` run is left for 8.2.
- [x] 3.3 Make `Stop-Ledger.ps1` stop the host from the pid in `terminal-host.json`, and document the host in `wiki/Contributing/Setup-And-Run.md`. Verify with a test in `api/tests/` against a mock `.ledger` folder under `.scratch/`, and with `python scripts/check_docs.py`.
  - Notes: `Stop-TerminalHost` kills the pid only when it still belongs to a `python` process, since Windows reuses pids; otherwise it only removes the file.

## 4. Device pairing (backend)

- [x] 4.1 Add the device store (`api/.ledger/devices.json` via `write_json_atomic`) and memory-only pending requests, challenges and device credentials, with the short code derived from the public key (design, "Device pairing and proofs"). Verify with tests: a request expires after ten minutes, a challenge is single-use and expires after 60 seconds, a credential expires after one hour and is cleared when Remote mode turns off, and pairings reload after a restart.
- [x] 4.2 Add `api/app/routers/devices.py` with the pairing, list, revoke, challenge and proof routes. Approve and reject are local only; revoke is local, or by the device itself. Verify with route tests using a key pair generated in the test: a remote approval is refused, a device revoking another device is refused, a valid signature returns a credential, a replayed nonce is refused, and a request with a proof updates last seen.
  - Notes: the short code hashes the raw public point `0x04 || x || y`, matching WebCrypto's `exportKey("raw")`; signatures are raw `r||s` as WebCrypto makes them. Every proof failure answers 403, and a request with a credential rewrites `devices.json` to update last seen. The device list's open-sessions field stays empty until group 5.
- [x] 4.3 Document the pairing flow and its routes in `wiki/Backend/Security.md` and `wiki/Backend/API-Routes.md`. Verify `python scripts/check_docs.py` passes.

## 5. Terminal routes and WebSocket (backend)

- [x] 5.1 Add `api/app/routers/terminals.py` with the targets, list, start, end and ticket routes. Remote callers need the token, a device credential and Remote mode ready; a start names only a target id, and the fifth start returns 409. Add `terminal_id` to `/api/live` items run by a portal session. Verify with route tests against a fake host client: an unpaired remote device is refused, a raw path in the start body is refused, a local start works with Remote mode off, and the live item carries `terminal_id`.
- [x] 5.2 Let `SecurityMiddleware` pass a WebSocket only on `/api/terminals/<id>/ws`, and add that route: it redeems a single-use 30-second ticket bound to session and device, checks `Origin` against `Host`, and relays frames to the host. Add the connection registry that closes remote connections when Remote mode turns off and a device's connections on revoke. Verify with tests using Starlette's WebSocket test client: other WebSocket paths still close with 1008, a reused or expired ticket is refused, a cross-origin connection is refused, and turning Remote mode off or revoking closes the right connections while the session keeps running.
  - Notes: the middleware also refuses a non-local WebSocket while Remote mode is off, and a device ticket needs Remote mode ready when redeemed. Viewers closed by the server get `{type: "closed"}` then code 1000. `/api/live` asks the host only when its file exists and never starts it.
- [x] 5.3 Check that `api/tests/test_layers.py` passes with the new modules. Update `wiki/Backend/Security.md` (WebSocket exception) and `wiki/Backend/API-Routes.md` (terminal routes). Verify `cd api; pytest` and `python scripts/check_docs.py` pass.

## 6. Gateway

- [x] 6.1 Add a `location /api/terminals/` block to `gateway/nginx.conf.template` with the WebSocket upgrade headers, the forwarded-for headers and a one-hour read timeout. Document it in `wiki/Services/Gateway.md`. Verify with a test in `api/tests/` that reads the template and checks the block keeps `X-Forwarded-For` and sets `Upgrade` and `Connection`, and with `python scripts/check_docs.py`.

## 7. Frontend

- [x] 7.1 Add a `deviceAuth` module in `web/src/api/`: a non-extractable P-256 key in IndexedDB, the pairing request and polling, challenge signing, holding the credential in memory and refreshing it, and the `x-ledger-device` header on terminal requests. Verify with Vitest tests using a mocked `crypto.subtle` and a mocked API client.
- [x] 7.2 Add the "Terminals" nav entry and the `/terminals` page: the portal session list (target, start time, started by, viewers, running or exited) and a Start button with a target picker. Add the confirm-to-end action using `ConfirmDialog`. Verify with Vitest tests: the list renders from a mocked query, starting sends only the target id, and the limit message shows on 409.
- [x] 7.3 Add the `/terminals/:id` terminal view with xterm.js and the fit add-on: it fetches a ticket, opens the WebSocket, writes binary frames, sends input and resize, and shows exited and closed states. Phones get the extra-keys row (Esc, Tab, Ctrl-C, arrows). Verify with Vitest tests using a mocked WebSocket: output is written to the terminal, typing sends an input frame, and a `closed` frame shows the reason.
- [x] 7.4 Add the `/terminals/devices` tab: the device list and pending requests with approve and reject on the PC only, and the pairing flow or "remove this device" on another device. Add the open-terminal button to a live session's control view when the item has `terminal_id`. Verify with Vitest tests for the local and remote views and for the button showing only with `terminal_id`.
  - Notes: the extra-keys row also has Shift-Tab (`[Z`), settling the design's open question. Revoke and "remove this device" ask for confirmation. Real IndexedDB, WebCrypto, xterm rendering and phone touch are left for 8.2 and 8.3.
- [x] 7.5 Document the pages in a new `wiki/Frontend/Terminals-Page.md` and `wiki/User-Guide/Terminals.md`, linked from `wiki/Home.md`, `wiki/_Sidebar.md` and the routing table in `CLAUDE.md`. Verify `cd web; npm test`, `npm run build` and `python scripts/check_docs.py` pass.

## 8. Integration checks

- [x] 8.1 Run the full suites: `cd api; pytest`, `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`, and `python scripts/check_docs.py`. Verify each exits 0.
  - Notes: api 1270 passed; scripts/tests 29 passed; web 385 passed; build passed with Vite's over-500 kB chunk warning (`index` 743 kB, `embed` 850 kB); docs check passed.
- [x] 8.2 Hand check on the PC with a real `claude` in a throwaway project under `.scratch/` that is added to the projects list: start a session from `localhost`, type `/` and see the menu, reload and see the screen come back, restart the backend and reopen the session, ask Claude to read a file outside the project and see it refused, then end the session. Record the results in the task notes.
  - Notes: run on 2026-11-23 with `claude` 2.1.330 in the listed project `the-ledger` instead of a throwaway one, driven through the frontend on localhost:8502 by a script and checked in a real browser. Passed: `/` opens the command menu with the user's own skills; reattaching replays the screen; the session survives a backend restart; a Read of `C:\Windows\win.ini` is refused by the guard; ending marks it exited. Fixed on the way: the Vite proxy did not forward WebSockets (`4f389e6`), and a session started under a Claude Code parent inherited its session markers, which turned transcript saving off and kept it out of the Live list.
- [ ] 8.3 Hand check from a second device with Remote mode on: an unpaired device is refused, pairing and approving on the PC works, the terminal opens and follows the PC's view, revoking on the PC closes it at once, and turning Remote mode off closes it while the session keeps running. Record the results in the task notes.

## Workflow follow-up

- Run `/opsx:archive` after review, which syncs the three spec deltas into `openspec/specs/`.
- After syncing, refresh the Purpose line of `openspec/specs/remote-session-control/spec.md`, which still says remote control never changes what the terminal accepts.
