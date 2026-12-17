## Context

The page sends a message by writing a `send` frame to the socket and, at once, adds the text to its own conversation as if it were delivered (`useTerminalSession.send`). The relay in `api/app/routers/terminal_relay.py` passes frames to the session host unchanged, and the host (`api/app/terminal_host/server.py`, `_pump_input`) calls `session.send`, which calls the SDK's `client.query`. Nothing goes back to the sender on success, and the only failure signal is a bare `error` frame that does not say which message failed. If the socket closes between the write and the host reading it, the page cannot tell. Permission cards are read from the pending-decision route, not the socket, and `PromptDock` is rendered only while the connection is open (`TerminalViewPage`), so a card vanishes during an outage instead of showing a state.

Designs followed: `TerminalStates.dc.html` frame 5 ("Not sent. The connection dropped.", Try again, Copy text), frame 4 (permission buttons disabled with "Reconnect to answer"), and `FlowTerminal.dc.html` "Permission request". The issue text says "the text stays in the box"; the design says the unsent message stays in the conversation and the draft is never lost. This change follows the design: the failed message stays in the conversation, and the box keeps whatever the user is typing now.

`terminal-connection-recovery` (its design.md, read while writing this) keeps a link state in `useTerminalSession` with the values `live`, `reconnecting` and `unreachable`. This change reads it and does not define it: "offline" below means any value other than `live`. A socket close that change 7 turns into a reconnect is what marks a pending message failed here. If the names change when change 7 is built, the task that wires it up adapts.

## Goals / Non-Goals

Goals: a message is never shown as delivered unless the host said it accepted it; a retry cannot deliver twice; the permission card shows a clear state offline and has the card's look from the design.

Non-goals: the Reconnecting and "Can't reach this PC" screens and the heartbeat (change 7); the message box being replaced by a Resume bar when a session ended (change 3, which owns the message-box requirement); queueing messages to send automatically after reconnect (the design asks the user to press Try again).

## Decisions

### An acknowledgement frame and a message id

The page gives each message an id (a counter plus a random part, unique within the page) and sends `{type: "send", id, text}`. The host answers `{type: "sent", id}` when `client.query` returned, and `{type: "error", message, id}` when it raised `InputFailedError` or the session had ended. `id` is optional on the way in, so an older page keeps working without acknowledgements, and an older page ignores the new frame (`parseTerminalFrame` returns null for unknown types). Considered: acknowledging on receipt by the relay. Rejected because the relay can receive a frame and still fail to reach the host; only the host knows Claude accepted it.

### Duplicate suppression by id on the host

"Try again" after a drop may repeat a message the host already accepted (the acknowledgement was the part that was lost). The host keeps the last 50 accepted ids per session (`RECENT_MESSAGE_IDS`, in memory, lost with the session) and, for a repeat, sends `sent` again without calling the SDK. This keeps Try again idempotent. Considered: letting the user risk a duplicate. Rejected because a doubled "commit them" message is costly. Risk: a host restart loses the ids, but a restart ends the sessions too.

### What counts as not sent

A message is pending from the write until `sent` arrives. It becomes failed when (a) the socket closes or the page starts reconnecting while it is pending, (b) no `sent` arrives within `ACK_WAIT_MS` (10 seconds; a named constant, a design choice, since an accepted `query` normally returns at once), or (c) the host returns an error naming its id. A failed message keeps its text and id in the page's conversation state. A late `sent` for a message already marked failed turns it back to sent, so a slow link does not leave a false warning. Sending while the socket is not open still returns false and keeps the draft in the box, as today.

### Try again and Copy text

Try again reuses the id and the text and sets the message to pending. It is enabled only when the connection is open. Copy text uses `navigator.clipboard.writeText`; where the clipboard is unavailable (an http address on a phone) the button selects the text in a read-only field as a fallback, so the user can still copy by hand. Both buttons sit under the message in the conversation, as in the design.

### Permission card offline

`PromptDock` is rendered whenever a session is open and not ended, not only while the socket is open, and receives an `offline` flag. While offline the card stays, all three controls are disabled and the card says "Reconnect to answer". The pending decision is read through the route the dock already polls; while the PC is unreachable that read fails, so the dock keeps showing the last card it had rather than treating a failed read as "no prompt". On return the next successful read either shows the card enabled or, if it is gone, "Answered elsewhere" (the existing neutral label, which stays as it is).

### Card look and "Always allow"

The code already orders Deny then Allow and shows "Always allow" as a link-style button (`PromptDock.tsx`), so the order and the quiet link are kept and covered by tests. What is added is the raised look: the card gets a warning-coloured border from the colour tokens in place of the subtle border, and on a phone the link sits under the pair. "Always allow" stays, which settles the issue's open question.

## Risks and trade-offs

- A message delivered while the page shows "Not sent" (ack lost) is fixed by the id on retry, but a user who copies the text and pastes it into a new message instead creates a duplicate. Accepted: the copy path is the user's choice.
- When the conversation is reloaded from saved history after a reconnect, a delivered message may appear twice: the saved copy and the page's local copy. The page drops its local copy once the saved history holds a user message with the same text after the send time; the task covers this with a test.
- The 10-second acknowledgement wait is a guess. If a real session is slow to accept `query`, the warning would flash and then clear (the late `sent` rule above limits the harm). The spike checks typical timing.
- The id is a viewer-chosen string, so the host limits it to 64 characters of letters, digits, `-` and `_` and refuses others with the existing schema error.

## Open questions

None that block the build.

## Verified findings (tasks 1.1 and 1.2)

Task 1.1, settled from the installed SDK source (claude-agent-sdk 0.2.190), without a real session: `ClaudeSDKClient.query(str)` builds one user message, writes it as one JSON line with `transport.write`, and returns. It does not wait for the reply or for the turn to end, so it returns at once also while a turn runs. `SubprocessCLITransport.write` raises `CLIConnectionError` when the process is not ready or has exited, and the host maps that to `InputFailedError`. So "query returned" means "the message was written to Claude's input", which is the strongest signal the SDK gives; the design's acknowledgement on `query` return stands and no fallback is needed. The real-world timing is not measured (no real session was started); the 10 second `ACK_WAIT_MS` and the late-`sent` rule cover a slow write. A fake-transport test in the host tests backs this finding.

Task 1.2: `terminal_relay.Viewer._browser_to_host` forwards each inbound frame to the host as is, and `terminal_service.refused_frame` refuses only a PC-only `set_mode`, so `id` on `send` crosses unchanged. `_host_to_browser` forwards every host frame as is, so `sent` and `error` with an `id` cross unchanged. The existing fake-host relay tests (`test_terminal_websocket.py`) show the pattern, and task 2.4 adds one for the new frames.

## UI review (task 5.2)

Reviewed with mock data at 1440, 768 and 390 wide against frame 5 of the states design and the "Permission request" flow. The Not sent message (online, offline, copy fallback) and the offline and answered-elsewhere card matched. Two things changed after the review:

- The permission card's `max-height: 60%` resolved against an auto-height wrapper and clipped Deny and Allow. It is now `60dvh`.
- A host refusal shows "Not sent." plus the host's reason, not "The connection dropped." (the design has no reason line, so the reason is an addition), and the reason is shown only under the message, not also as a page-level line.

Accepted departure: "Always allow" is a quiet link with no underline, as in the design.
