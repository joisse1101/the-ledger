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

`useTerminals` polls `GET /api/terminals` every three seconds while the page is open. Each row shows the label, start time, who started it (this PC, the device's name from `useDevices`, or "a paired device"), viewers and running or exited with the exit code. Start sends `{target_id}` and nothing else, then opens the new session. A 409 shows the limit message. End is confirmed with `ConfirmDialog`.

## Terminal view

On mount (and on each Reconnect) the view:

1. creates an xterm.js `Terminal` with the fit add-on and colours read from `tokens.css`,
2. fetches a single-use ticket with `POST /api/terminals/{id}/ticket`,
3. opens `ws(s)://<page host>/api/terminals/{id}/ws?ticket=` with `binaryType = "arraybuffer"`,
4. sends a resize frame when the socket opens, which makes the server redraw the screen.

A session has one size, so the device in use sets it. The view sends a resize frame again when its container gets focus (`focusin`) and before each keystroke. The host skips an unchanged size, except each viewer's first resize, so these repeats cost nothing. When a phone opens a session the PC's view turns phone-sized until someone uses the PC again.

Binary frames are written to xterm as `Uint8Array`. Text frames are parsed by `parseTerminalFrame`: `exit` shows the exit code and stops sending, and `closed` shows the server's reason with a Reconnect button. A bare socket drop shows "The connection was lost." A `ResizeObserver` on the container calls `fit()` and sends a resize frame. Unmounting closes the socket and disposes the terminal.

The view stays above a phone's on-screen keyboard. `index.html` sets `interactive-widget=resizes-content`, so Android Chrome shrinks the page for the keyboard and the terminal refits. Safari ignores that, so `useKeyboardInset` measures how much of the window the keyboard covers from `visualViewport` and the view subtracts it (`--keyboard-inset`).

On a narrow screen an extra-keys row sends Esc, Tab, Shift-Tab (it switches Claude's permission mode), Ctrl-C and the four arrows as the bytes a terminal sends. The buttons keep focus on the terminal so the phone keyboard stays up.

## Devices tab

On the PC the tab lists pending requests with their short codes (Approve, Reject) and the paired devices (Revoke, confirmed). On a paired device it lists the devices without those controls and offers "Remove this device" on its own row, confirmed. A device with nothing paired sees `PairingFlow`: a name field, then the short code while it waits.

## Live list link

`LiveControl` shows an "Open terminal" link to `/terminals/<id>` only when the live item has `terminal_id`.

## Tests

- `deviceAuth.test.ts`: key, short code, polling, proofs, refresh, retry, refused proof. Uses a fake `crypto.subtle`, storage and request function.
- `TerminalsPage.test.tsx`: list, start, limit message, end, access states.
- `TerminalViewPage.test.tsx`: fake xterm, fit add-on and WebSocket. Output, input, resize, exit, closed, reconnect, extra keys.
- `DevicesPage.test.tsx`: the PC view, the paired-device view, pairing.
- `Nav.test.tsx` and `LiveControl.test.tsx`: the nav entry and the open-terminal button.

The IndexedDB code in `deviceStorage.ts` has no test, because jsdom has no IndexedDB. The tests replace it with an in-memory fake.
