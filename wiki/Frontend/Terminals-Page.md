# Frontend: terminals pages

This page explains how the Terminals pages are built: the session list, the terminal view, the devices tab and the `deviceAuth` module they rely on. Read it before changing them. Remote mode is defined in the [Glossary](../Glossary.md#remote-mode).

> Requirements live in the [browser-terminal](../../openspec/specs/browser-terminal/spec.md) and [device-pairing](../../openspec/specs/device-pairing/spec.md) specs. This page describes how the code meets them, not what they must do. The routes are in [API routes](../Backend/API-Routes.md#terminals-portal-sessions) and the proof rules in [Security](../Backend/Security.md#device-pairing).

## Where the code is

- `web/src/pages/TerminalsLayout.tsx` is the heading and the Sessions / Devices tabs.
- `web/src/pages/TerminalsPage.tsx` is the session list (`/terminals`).
- `web/src/pages/TerminalViewPage.tsx` is the terminal (`/terminals/:id`).
- `web/src/pages/DevicesPage.tsx` is the devices tab (`/terminals/devices`).
- `web/src/components/terminals/PairingFlow.tsx` is the pairing form and waiting screen.
- `web/src/api/deviceAuth.ts` and `deviceStorage.ts` hold the device key and proofs.
- `web/src/api/terminalSocket.ts` builds the WebSocket address and parses status frames.
- `web/src/hooks/useTerminalAccess.ts` says whether this browser may use terminals.
- `web/src/hooks/useTouchScroll.ts` and `web/src/lib/touchScroll.ts` turn a swipe into wheel events.

## Who may see what

`useTerminalAccess()` returns one of four answers from `useMeta()` and the stored device id:

- `ready`: the PC's own browser (always, Remote mode or not), or another device that is paired while Remote mode is on.
- `needs-pairing`: another device, Remote mode on, nothing paired in this browser.
- `unavailable`: another device while Remote mode is off. The layout and the terminal view send it to `/`.
- `loading`: not known yet. Nothing is rendered and nothing is requested.

`Nav` shows the Terminals link to the PC always and to another device only while Remote mode is on (`remoteOrLocal`). This is only UX: the server refuses terminal requests regardless, and a paired device's request also needs its credential.

## Device proofs (`deviceAuth.ts`)

`createDeviceAuth(deps)` takes its storage, request function, `crypto.subtle`, clock and wait as dependencies so tests replace them. The exported `deviceAuth` is the instance the app uses.

- **The key.** `requestPairing(name)` makes a non-extractable ECDSA P-256 pair and stores it in IndexedDB (`deviceStorage.ts`). It posts only `kty`, `crv`, `x` and `y` of the public key, then works out the six-character short code itself from the SHA-256 of the raw public key, as the Security page describes.
- **Approval.** `waitForApproval(id, signal)` polls `GET /api/devices/pair-requests/{id}` every two seconds. `approved` stores the `device_id` beside the key. `rejected` and a 404 (expired after ten minutes) are reported as such.
- **The credential.** `terminalFetch(path, init)` is `apiFetch` plus the `x-ledger-device` header. It asks for a challenge, signs the nonce string's UTF-8 bytes (raw `r || s`, base64url, no padding) and posts the proof. The credential is held in memory only, shared by concurrent requests, and refreshed 60 seconds before it ends.
- **A 403.** A paired device proves again once and retries once before giving up.
- **A refused proof.** The stored pairing is cleared and `NotPairedError` is thrown. The pages invalidate the stored-device query, so the next render shows the pairing flow.
- **The PC.** With no stored device id the header is simply left off, so the PC's browser never pairs and never proves.

Every terminal and device query hook in `queries.ts` goes through `terminalFetch`, except the PC-only approve, reject and revoke, which use `apiFetch`.

## Session list

`useTerminals` polls `GET /api/terminals` every three seconds while the page is open. The list mixes sessions started here (`origin: "portal"`), sessions running in the user's own console and sessions that ended in the last ten minutes (both `origin: "terminal"`). The rows are typed as `TerminalRow` in `types.ts`, a union on `origin`: a terminal row has no viewers, starter or exit code.

The start form has three controls and a Start button:

- **Project** lists the projects the server offers as start targets, grouped by project folder.
- **Worktree** lists that project's own folder and its worktrees, then "+ new…". Choosing "+ new…" shows a Name field (60 characters) and a Type field (20 characters, `feat` by default). It is offered only when the project's own folder is a target, because the new worktree is created from it.
- **Mode** is New, Continue or Resume (`ButtonSelector`). Resume shows a hint that Claude Code's own list of past sessions opens in the terminal. Continue on a target whose `has_live_session` flag is set asks first through `ConfirmDialog` ("Continue anyway"), because Continue may open the session that is already running there and two Claude Code processes would write to it. A failed start shows its error inside that dialog. Starting a new worktree never asks, since a new folder has no session to open.

Start is the page's primary action (`button-primary`, kept while it reads "Starting…"). Start sends `{target_id, mode}`, plus `new_worktree: {name, type}` when "+ new…" is chosen, then opens the new session. It is disabled until a worktree name is typed. A 409 shows the limit message and any other refusal (a bad name, an existing folder, a git failure, an outdated session host) shows the server's message after "Couldn't start". The server names the kept worktree path when a start fails after the worktree was created.

Each row shows the label, start time, and its status. A portal row adds who started it (this PC, the device's name from `useDevices`, or "a paired device") and its viewers, and an exited one shows the exit code. A terminal row says "in a terminal". The buttons follow the row:

- **Open** appears only on a running portal row.
- **Resume** appears on every exited row and on every terminal row, and calls `POST /api/terminals/resume` with the row's `session_id`. It is disabled with a reason when `folder_exists` is false or the id is not known yet.
- A running terminal row asks first through `ConfirmDialog` ("Resume anyway"), because a second Claude Code on the same session would write to it as well.
- **End** appears only on a running portal row and is confirmed with `ConfirmDialog`.

Resume opens the new session on success. A 409 shows the limit message.

## Terminal view

On mount (and on each Reconnect) the view:

1. creates an xterm.js `Terminal` with the fit add-on and colours read from `tokens.css`,
2. fetches a single-use ticket with `POST /api/terminals/{id}/ticket`,
3. opens `ws(s)://<page host>/api/terminals/{id}/ws?ticket=` with `binaryType = "arraybuffer"`,
4. sends a resize frame when the socket opens, which makes the server redraw the screen.

A session has one size, so the device in use sets it. The view sends a resize frame again when its container gets focus (`focusin`) and before each keystroke. The host skips an unchanged size, except each viewer's first resize, so these repeats cost nothing. When a phone opens a session the PC's view turns phone-sized until someone uses the PC again.

Binary frames are written to xterm as `Uint8Array`. Text frames are parsed by `parseTerminalFrame`: `exit` shows the exit code and stops sending, and `closed` shows the server's reason with a Reconnect button, which is the view's primary button (the text box's Send drops its primary style while Reconnect shows). A bare socket drop shows "The connection was lost." A `ResizeObserver` on the container calls `fit()` and sends a resize frame. Unmounting closes the socket and disposes the terminal. The terminal is built with xterm's `screenReaderMode: true`, which gives it its own accessibility tree. The container is a `role="group"` named "Terminal output" and is not a tab stop, so keyboard focus goes straight to xterm's own input, and the exit notice is a `role="status"`.

The view stays above a phone's on-screen keyboard. `index.html` sets `interactive-widget=resizes-content`, so Android Chrome shrinks the page for the keyboard and the terminal refits. Safari ignores that, so `useKeyboardInset` measures how much of the window the keyboard covers from `visualViewport` and the view subtracts it (`--keyboard-inset`).

The header also carries the session's **Auto-approve** switch (`AutoApproveControl`, see [Frontend: sessions page](Sessions-Page.md#auto-approve)), so a phone can switch it without the Sessions page. The terminals row's `session_id` (null until known) is matched against `useLive({ auto: true, enabled: ready })`. When the id is null or that session is not in the live list, such as after it exited, nothing is rendered. The control also stays hidden until a prompt has been relayed. The switch is editable for any browser that may use terminals, so the PC opened through its network address (which the server treats as another device) needs to be paired first, as for terminals themselves.

On a narrow screen an extra-keys row sends Esc, Tab and Ctrl-C as the bytes a terminal sends, and has a fourth, icon-only keyboard button (accessible name "Type text to send", `aria-haspopup="dialog"`). The four sit in one row of a four-column grid of touch-sized keys. Each key goes through the same path as a typed key, so the terminal's size is sent first. The three keys keep focus on the terminal so the phone keyboard stays up. Shift-Tab, the arrows, PgUp and PgDn are not offered; a swipe scrolls the terminal (see below).

The keyboard button opens `TerminalTextDialog` (in `web/src/components/terminals/`), so the phone's own keyboard, with its suggestions and corrections, can be used. It follows the `ConfirmDialog` pattern: a native `<dialog>` kept mounted, with `showModal()` synced to `open`, `aria-modal`, `aria-labelledby` the title "Send text to the terminal", and Esc, a backdrop click and Cancel all calling `onClose`. It holds a multi-line text box, a hint, and Cancel, Insert and Send. Opening focuses the text box and closing returns focus to the element that was focused when it opened (the keyboard button). Enter in the text box adds a line. Edits stay in the box, and only the final text reaches the session. **Send** delivers the text and then `\r` as a second input frame, because Claude Code reads one chunk ending in `\r` as a pasted line break instead of a submit. An empty box sends `\r` alone, which confirms a menu choice. **Insert** delivers the text with no `\r` and only closes when the box is empty. Send and Insert clear the draft and close; Cancel and Esc close and keep the draft for next time. Both use the same resize-first path as a typed key. The keyboard button is disabled unless the connection is open, so the dialog cannot be opened once the session exits or the viewer is disconnected. Wide screens have neither the keys nor the dialog, because the terminal takes keys directly there.

A swipe scrolls the terminal on a touch screen. Claude Code turns on mouse reporting, and xterm.js then has no history of its own to scroll, so `useTouchScroll` watches `touchstart` and `touchmove` on the container and dispatches a `WheelEvent` on xterm.js's element for every three rows of finger travel (`wheelSteps` in `web/src/lib/touchScroll.ts`), at the touch point. xterm.js turns each one into a wheel code, and Claude Code moves three lines per code. A finger moving down is a wheel turned up, so it shows earlier lines. Travel under 10 px counts as a tap and does nothing, so a tap still focuses the terminal. That is the path while `term.modes.mouseTrackingMode` is not `"none"`. When mouse reporting is off (a plain shell), xterm.js ignores both touch drags and synthetic wheel events on its own history, so the hook calls `term.scrollLines` with three rows per step instead (negative for a finger moving down). Past the threshold the hook cancels the browser's own scroll in both modes. The container has `touch-action: none` so the browser sends the page the `touchmove` events.

## Devices tab

On the PC the tab lists pending requests with their short codes (Approve is the primary button; Reject is a plain one, not red, since a rejected device can just ask again) and the paired devices (Revoke, confirmed). On a paired device it lists the devices without those controls and offers "Remove this device" on its own row, confirmed. A device with nothing paired sees `PairingFlow`: a name field with a primary Request pairing button, then the short code while it waits.

The short code shows under a visible "Pairing code" caption, large and bold, both on the PC's request rows and on the waiting device. The device name field has a visible "Device name" label. Each Revoke button is named "Revoke" plus the device's name for screen readers, while its visible text stays "Revoke".

## Live list link

`LiveControl` shows an "Open terminal" link to `/terminals/<id>` when the live item has `terminal_id`. When it has none, it shows a Resume button instead. The button asks first, because the session still runs outside the portal, then calls the same resume route and opens the new terminal.

## Tests

- `deviceAuth.test.ts`: key, short code, polling, proofs, refresh, retry, refused proof. Uses a fake `crypto.subtle`, storage and request function.
- `TerminalsPage.test.tsx`: list, the start form (each mode's body, new-worktree fields, limit and git messages), terminal and ended rows, Resume with and without confirmation, end, access states.
- `TerminalViewPage.test.tsx`: fake xterm, fit add-on and WebSocket. Output, input, resize, exit, closed, reconnect, the extra keys (order, bytes, removed keys absent, absent on a wide screen), the keyboard button (opens the dialog, disabled until open and after exit or disconnect), and the header's auto-approve switch (live, no session id, exited, refused).
- `web/src/components/terminals/TerminalTextDialog.test.tsx`: Send (text then Enter as two frames, Enter alone when empty), Insert (text only, nothing when empty), Cancel, Escape and backdrop close, draft kept after Cancel and cleared after Send or Insert, focus into the box and back to the opener.
- `touchScroll.test.ts`: no step under the tap threshold, one step per three rows each way, leftover carried to the next move.
- `useTouchScroll.test.ts`: a downward swipe dispatches wheel-up events, an upward swipe wheel-down, a tap dispatches none, mouse reporting off scrolls the history with `scrollLines` instead, and unmount removes the listeners.
- `DevicesPage.test.tsx`: the PC view, the paired-device view, pairing, and the accessible names (Revoke buttons, "Pairing code" figure, "Device name" label).
- `Nav.test.tsx` and `LiveControl.test.tsx`: the nav entry, the open-terminal button and the Resume button.

The IndexedDB code in `deviceStorage.ts` has no test, because jsdom has no IndexedDB. The tests replace it with an in-memory fake.
