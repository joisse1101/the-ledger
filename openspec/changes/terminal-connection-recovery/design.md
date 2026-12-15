# Design: terminal connection recovery

## Context

The session view opens one WebSocket per portal session (`web/src/hooks/useTerminalSession.ts`). Today a bare drop sets the connection to `closed` with "The connection was lost." and shows a Reconnect button that raises `attempt`. A socket that dies without closing is never noticed, because an idle session sends nothing. The host (`api/app/terminal_host/server.py`) forwards frames in `_pump_output`; the relay (`api/app/routers/terminal_relay.py`) passes every host frame to the browser unchanged. The gateway keeps the socket open for an hour (`proxy_read_timeout 3600s`), so it will not drop an idle link by itself.

This follows `TerminalStates.dc.html` frames 4 ("PC cannot be reached") and 5 ("Reconnecting, and a message that did not send") and the "Connection" rules in `FlowTerminal.dc.html`. Where the issue and a design file differ, the file wins. They do not differ on wording here.

## Constants

These are design choices, not facts from the SDK. They live as named constants so they can be tuned in one place.

| Name | Value | Where | Meaning |
| --- | --- | --- | --- |
| `HEARTBEAT_INTERVAL_S` | 2 | host, `server.py` | Seconds of quiet before the host sends a `heartbeat` to a viewer. |
| `RECONNECTING_AFTER_MS` | 5000 | `useTerminalSession.ts` | No frame for this long shows "Reconnecting…". |
| `UNREACHABLE_AFTER_MS` | 60000 | same | No frame for this long shows "Can't reach this PC". |
| `RETRY_EVERY_MS` | 15000 | same | Gap between automatic reconnect attempts. |
| `CAUGHT_UP_SHOW_MS` | 3000 | same | How long "Reconnected. Caught up." stays. |
| `HISTORY_PAGE_SIZE` | 200 | `useSessionHistory.ts` (exists) | First page and each "Load earlier" page. |

The heartbeat interval is 2 seconds, well under the 5-second rule, so one missed heartbeat does not trip "Reconnecting…" but two to three do. `CAUGHT_UP_SHOW_MS` is an assumption; the design says only that the bar "goes away".

## Decisions

### A heartbeat frame from the host

The brief and the design say "no events for 5 s", but an idle session sends no events, so silence would be ambiguous. The host's `_pump_output` waits on the viewer's queue with a timeout of `HEARTBEAT_INTERVAL_S` and sends `{"type": "heartbeat"}` when it times out. The frame carries nothing else. Sending it only after a quiet gap means a busy session adds no traffic.

The alternative was a WebSocket ping, which the browser cannot observe from script, so it cannot drive a visible state. Another was a client-to-host ping with a reply; it costs a round trip and needs inbound parsing changes for no gain, because the heartbeat already proves the link in the direction the page needs.

Because the heartbeat crosses the host, the relay and the gateway, its silence covers all three hops. The page cannot tell which hop failed, and the design copy ("It may be asleep or turned off") does not claim to.

### The page tracks the last frame, not the socket's state

The hook records the time of every frame it parses, including a heartbeat, in a ref and re-evaluates on a one-second timer. Elapsed time gives the link state: under 5 s `live`, 5 to 60 s `reconnecting`, beyond that `unreachable`. A socket whose `onclose` fires without a prior `closed` or `exit` frame also counts as lost: its clock starts from the last frame as usual, so the states appear on the same schedule, and a reconnect attempt begins at once.

Using the last-frame time rather than `readyState` is what catches a half-open socket (a sleeping PC, a phone that changed network), which stays "open" in the browser for minutes.

### Reconnect by the existing `attempt` counter

`useTerminalSession(id, ready, attempt)` already tears down and rebuilds on `attempt`. The recovery loop raises it: once when the loss starts, then every `RETRY_EVERY_MS`, and at once on "Retry". Each attempt fetches a new single-use ticket, so nothing is reused. An attempt that fails to fetch a ticket because of a `NetworkError` counts as lost and keeps the loop going; a 403 or 404 (the device was revoked, the session is gone) stops it and shows the existing "Disconnected" notice, because retrying cannot help.

A `closed` frame (revoke, Remote mode off) and an `exit` frame stop the loop for the same reason. A socket that closes after an `exit` frame is not a loss.

The link state must not reset to `live` when an attempt starts, or the bar would flicker every 15 seconds. It resets only when a new socket delivers its first frame.

### Catching up

The page already reloads history on `attempt` (`useSessionHistory`) and the host replays the status and the current turn's events to every new viewer; live entries are de-duplicated by key. So catching up is existing behaviour, and this change adds only its announcement. "Reconnected. Caught up." shows when the first status frame of a new socket has arrived after the history reload finished, so the words are true when they appear. The user's own sent messages are kept in `live` and the draft sits in the message box, both untouched by a reconnect.

### The 200-message window

Verified in code: `message_service.HISTORY_LIMIT` is 200 and the history route caps `limit` at it; the page's first page is `HISTORY_PAGE_SIZE` 200. So the issue's open doubt is settled and no backend change is needed.

The page already has a "Load earlier messages" button and loads on scroll-to-top. The build keeps both, renames the button "Load earlier" as the design says, and adds the line "Showing the last 200 messages" above it. The line is shown only while the first page is the only one loaded, because after "Load earlier" it would be false. It appears only when there are earlier entries.

### Telling the two failure states apart

The shell banner ("Can't reach the server…", `ServerBanner`, driven by `useServerProblem`) reads the query cache: it appears when polled queries fail. The new bar and panel read only this socket's frames. They are independent on purpose: the same cause can raise both, and then the person sees the banner and the session's own state, which is more specific. A case where only one appears is real. When the host restarts, the socket drops but the list still refreshes, so only the session state shows. When the server answers with errors, the banner shows and the socket may stay fine. The wiki page states this rule. It is an assumption, not tested on a real network drop, that the two together do not read as contradictory; the build checks it on a phone with Wi-Fi turned off (see the first task group).

## Departures from the design

- The design's header line for the unreachable state reads "branch · Last seen 14:31" and for reconnecting "branch · Running on the PC". The build puts the connection text in the status row that `terminal-session-end-resume` built, in place of the old `connectionText` string. If that row does not hold a branch, the branch is left out.
- The design shows the message box in the offline frame with Send visible. This change leaves sending alone; `terminal-message-delivery` decides what Send does while offline.
- The design shows "Offline" as a status word with a Retry button inside the same row. The build shows the Retry button in the panel and the word "Offline" in the status row, so both stay reachable on a phone.

## Risks

- A heartbeat every 2 seconds per viewer is small traffic, but the host sends it for each attached viewer even when nobody looks at the page; a background tab throttles its timers to about a second, which is fine for a 5-second rule. Browsers may delay timers in a frozen tab, so the page can show "Reconnecting…" briefly when the tab wakes; the first frame after wake clears it.
- A host older than this change sends no heartbeat. The new page would then call every idle session unreachable after 5 seconds. The host and the page ship in one release and the host is restarted by the installer, so this should not occur; the start route already refuses an outdated host. If it can occur, the page sends no state until it has seen one heartbeat from the host (a `sawHeartbeat` flag). The build uses that guard, which costs nothing.
- Automatic retry every 15 seconds uses a ticket and a socket each time; the host limits nothing here, but each ticket is single-use and short-lived, so a long outage creates only a small number of discarded tickets.

## Open questions

None that block the build. The duration of "Reconnected. Caught up." is a design assumption recorded above.
