# Design

## Context

See proposal.md for why. Today `POST /api/sessions/{id}/auto-approve` refuses anything that is not
`is_local(request)`, and the only switch is in `LiveSessionPanel` on the Sessions page, which is
desktop-only. Auto-approve state lives in memory in `PendingDecisions`
(`api/app/domain/pending_decisions.py`) as `session id -> expiry`, beside the Remote mode state, under
one lock.

The terminal routes already have the gate this change needs. `terminal_service.authorize(local,
credential)` returns `local` for the PC, or the paired device's id when Remote mode is ready and the
`x-ledger-device` header holds a live device credential. A device credential is the short-lived value a
paired browser gets by signing a one-time server challenge. Anything else raises `Forbidden` (403).

On the web side, `deviceAuth.terminalFetch` adds that header when this browser holds a pairing, and
retries once with a fresh proof on a 403. `useTerminalAccess()` already says whether this browser may
use terminals (`ready` for the PC, and for a paired device while Remote mode is on).

## Goals / Non-Goals

**Goals:**

- Reuse the terminal gate as is, so "may switch auto-approve" and "may use terminals" never drift apart.
- Make a device-set switch end with Remote mode and with revoking, without a background timer.
- Keep the widget and the existing Sessions page switch working unchanged.

**Non-Goals:**

- No new kind of permission or per-device setting. Pairing is the only gate.
- No change to which prompts auto-approve may answer (`auto_approve_policy.py` is untouched).
- No change to how Remote mode itself starts, stops or expires.
- No auto-approve control on the Terminals list rows.

## Decisions

### The route calls `terminal_service.authorize` instead of `is_local`

The route reads the `x-ledger-device` header and passes `authorize(is_local(request), header)` to the
service as the caller (`local` or a device id). A 403 from `authorize` keeps its message ("Remote mode is
not ready", "this device is not paired or has not proven its key"), so the UI can show why.

The alternative was a second, auto-approve-specific check. It was rejected because it would duplicate the
Remote-mode-ready and proof rules and could drift from the terminal ones.

### Each switch-on records who switched it on

`_auto_approve` becomes `session id -> (expiry, owner)`, where `owner` is `None` for the PC or the device
id. `set_auto_approve(session_id, enabled, owner)` stores it. The latest switch-on owns the entry and
restarts its 8-hour limit; switching off clears it whoever the owner is. Any caller allowed to switch
may switch off a session another caller switched on, because turning it off only makes things safer.

### Device-owned entries end when Remote mode is seen off, under the same lock

Remote mode and auto-approve share `PendingDecisions` and its lock, so the store drops every entry with
a device owner at each point where it learns Remote mode is off:

- `set_remote_mode(False)`.
- `_remote_enabled()` when it finds the expiry has passed.
- `set_remote_mode(True)`, which first calls `_remote_enabled()` so an expiry nobody observed still
  clears old entries before the new Remote mode session starts.

`auto_approve_enabled()` also returns False for a device-owned entry while Remote mode is off. That
covers the gap between expiry and the next call that observes it, so `request_decision()` never
approves on a device's behalf after Remote mode has ended.

The alternative was a Remote-mode generation counter stored with each entry. It works too, but adds a
second concept for the same rule; clearing at the transition is simpler to test.

### Revoking a device clears its entries through the existing revoke listener

`device_service.on_revoke(listener)` already exists; terminal_service registers one to close
connections. A new `PendingDecisions.clear_auto_approve_by(device_id)` is registered the same way at
startup, where the terminal listener is wired. It removes only entries owned by that device.

### The live payload names the owner

`live_with_prompts()` adds `auto_approve_by`: the owning device's name, or `null` when auto-approve is off
or the PC switched it on. The domain keeps the device id; the name is looked up in `device_service` when
the row is built, and an id with no device (a revoke racing the read) gives `null`. The field is
additive, so the widget and older clients ignore it.

### The web switch is editable wherever terminals are usable

`AutoApproveControl` shows the switch when `useTerminalAccess()` is `ready` instead of when
`meta.is_local`. Otherwise it keeps the read-only caption. The caption and the switch's label add the
owner, for example "Auto-approve on (Pixel 8)". `useSetAutoApprove` sends through
`deviceAuth.terminalFetch`. On the PC, no pairing is stored, so it sends no header, as today. Its
single retry on a 403 is safe because switching to a given state is idempotent.

### The terminal view finds its live session through the terminals row

`TerminalViewPage` already loads the terminals list and finds its row by terminal id. That row's
`session_id` (null until known) is matched against `useLive({ auto: true, enabled: ready })` to get the
`LiveSession`, and `AutoApproveControl` renders in the page header beside the connection state. When
the id is null or the session is not in the live list, the control renders nothing. The control already
hides itself until a prompt has been relayed.

## Risks / Trade-offs

- [A lost phone that is not yet revoked can switch auto-approve on] → It still needs a proof of the
  key that never leaves that browser, plus Remote mode ready. Revoking it ends what it switched on, and
  dangerous shell commands, questions and plans still wait for a person.
- [The PC opened through its network address counts as another device] → This is unchanged
  behaviour, the same as for terminals. The wiki will state it.
- [Remote mode turned off then on again quickly could keep a device's entry] → `set_remote_mode(True)`
  observes expiry first, and an explicit switch-off clears at once, so no entry outlives a Remote mode
  session. A test covers off-then-on.
- [The terminal view polls `/api/live` every 2 seconds while open] → This is the same interval as the
  Live list. It stops when the page is not ready, and React Query shares the cache with the Sessions
  page.
- [A second owner silently takes over a PC-set entry] → This only happens when someone switches it on
  again, which the UI does not offer while it is on. Last switch-on wins, and the caption shows the
  new owner.

## Migration Plan

Nothing to migrate: the state is in memory and resets on restart. Rolling back restores the local-only
check, and the extra `auto_approve_by` field is simply ignored.
