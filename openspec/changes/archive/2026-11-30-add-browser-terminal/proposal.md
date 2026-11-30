# Proposal

## Why

Today the dashboard can only watch a Claude Code session and answer its permission prompts. Starting a session, or typing into one, still needs a terminal on the PC. The user wants to run their usual interactive `claude` session from the browser, on the PC or a phone: start it in one of their projects, follow it, and type into it, as a terminal in the browser.

A browser that can type into Claude is as powerful as a login to the PC. So a stolen access token on its own must not be enough to open a terminal.

## What Changes

- **Start a session from the portal.** The user picks one of the listed projects, or one of its worktrees, and the app starts plain interactive `claude` there. The browser never supplies a folder path; the server resolves the target from its own list.
- **A real terminal in the browser.** The app runs `claude` in a pseudo-terminal (a terminal the app owns, so it can read the screen and send keystrokes). The browser shows it and sends keystrokes over a live two-way connection (a WebSocket).
- **Follow and list sessions.** The portal lists the sessions it started. Several devices can watch one at once, and a device that reconnects sees the recent screen again. Any authorized viewer can end a session. At most four run at once.
- **Sessions outlive the backend.** A separate session host process owns the terminals, so restarting the backend does not end them.
- **A guard inside each session.** Each portal session gets a hook (a script Claude Code runs before every tool call) that refuses tool calls naming a path outside the project folder. It catches mistakes, not a determined attacker.
- **Device pairing.** A phone or laptop must be paired before it can start or open a terminal. Pairing creates a key that stays in the browser and can't be copied out of it. The user approves each new device once, from the PC's own browser. Each request is then proved with that key, on top of the access token and Remote mode.
- **Device list.** The portal lists paired devices: name, when paired, last seen, and which terminal each has open now. Only the PC can approve or revoke devices; a device can also remove itself. Revoking closes that device's terminals at once. Pairings are kept on disk, so they survive restarts.
- **Gateway WebSocket support.** The network gateway forwards WebSocket connections for terminal traffic.
- Sessions started in the user's own terminal are **not** affected. They can't be attached to, and they keep working as they do today.

## Capabilities

### New Capabilities

- `browser-terminal`: starting interactive Claude Code sessions in allowed project folders from the portal, showing and driving them in the browser, listing, following and ending them, and the in-session path guard.
- `device-pairing`: pairing devices with a key held in the browser, approving and revoking them from the PC, the device list, and the device proof that terminal access requires from other devices.

### Modified Capabilities

- `network-access`: terminal access from another device needs a paired device's proof in addition to the access token. A terminal's WebSocket opens with a single-use ticket instead of the bearer header, which browsers can't send on a WebSocket. The gateway forwards WebSocket upgrades.

## Impact

- **Backend (`api/`)**: new terminal and device routes, a session host process using a pseudo-terminal library (`pywinpty`, for Windows ConPTY), WebSocket handling (adds `websockets` to the requirements), and a device store under `api/.ledger`. `SecurityMiddleware` currently refuses every WebSocket; it gains one ticket-gated terminal route.
- **Frontend (`web/`)**: a terminal view using xterm.js (`@xterm/xterm` and `@xterm/addon-fit`), a start-session dialog, a terminals list, a devices page, and the pairing flow.
- **Gateway (`gateway/`)**: WebSocket upgrade headers and a long read timeout on the terminal route.
- **Docs**: `wiki/` pages for the backend security, live sessions, the gateway and the sessions page, plus the glossary.
- **Unaffected**: terminal-started sessions, the relay hook, auto-approve, and the local-only rules for deletes, Remote mode and settings.
- **Assumed, not yet checked**: that the installed `claude` CLI accepts `--settings <file>` (to add the guard hook for one session only) and `--session-id <uuid>` (to tie a terminal to its transcript exactly).
