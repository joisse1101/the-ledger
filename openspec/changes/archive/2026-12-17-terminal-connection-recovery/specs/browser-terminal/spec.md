## ADDED Requirements

### Requirement: The session host SHALL send a heartbeat frame to every attached viewer
The terminal session host SHALL send a frame of type `heartbeat` to each attached viewer every 2 seconds in which it sent that viewer no other frame, so that a viewer can tell a quiet session from a lost link. The relay SHALL pass it to the browser unchanged. A page SHALL treat any frame, including a heartbeat, as proof that the link is alive, and SHALL ignore a heartbeat otherwise.

#### Scenario: An idle session still sends frames
- **WHEN** a session is idle and a viewer is attached for 7 seconds with no event
- **THEN** the viewer receives at least three `heartbeat` frames

#### Scenario: A busy session needs no heartbeat
- **WHEN** a viewer receives an event every second
- **THEN** the host sends it no `heartbeat` frame

### Requirement: The page SHALL show "Reconnecting..." when no frame arrives for 5 seconds
While a session's socket has been open and the page then receives no frame of any kind for 5 seconds, or the socket closes without a reason from the server, the session view SHALL show a bar reading "Reconnecting…" with the line "Claude keeps working on the PC meanwhile." The page SHALL start trying to open a new socket at once, and SHALL repeat the attempt every 15 seconds until it succeeds or the unreachable state is left by Retry. The conversation and the message box SHALL stay on screen.

#### Scenario: The link goes quiet
- **WHEN** a session view is open and 5 seconds pass with no frame
- **THEN** the view shows "Reconnecting…" and "Claude keeps working on the PC meanwhile."

#### Scenario: The socket drops without a reason
- **WHEN** the socket closes and no `closed` or `exit` frame came before it
- **THEN** the view shows "Reconnecting…" after the 5 seconds, and an attempt to reconnect has already begun

#### Scenario: The server ends the link on purpose
- **WHEN** the page receives a `closed` frame (a revoked device, or Remote mode turned off) or an `exit` frame
- **THEN** the page does not reconnect and shows the existing disconnected or ended notice

### Requirement: The page SHALL show "Can't reach this PC" after 60 seconds without a frame
When the page has received no frame for 60 seconds, the session view SHALL replace the reconnecting bar with a panel reading "Can't reach this PC" and the line "It may be asleep or turned off. Your sessions keep their history, and anything running there carries on.", SHALL show the status word "Offline" and "Last seen HH:MM" in the header line, and SHALL show a "Retry" button. The conversation SHALL stay on screen.

#### Scenario: A minute with no frame
- **WHEN** 60 seconds pass with no frame and the last frame arrived at 14:31
- **THEN** the view shows "Can't reach this PC", "Last seen 14:31", the word "Offline" and a "Retry" button

#### Scenario: Last seen is the browser's own clock
- **WHEN** the panel shows "Last seen 14:31"
- **THEN** 14:31 is the time the page last received a frame, and no backend field supplies it

#### Scenario: Retry now
- **WHEN** the user presses "Retry" while the view shows "Can't reach this PC"
- **THEN** the page opens a new socket at once without waiting for the 15-second repeat

#### Scenario: Retry button
- **WHEN** the panel is showing
- **THEN** "Retry" opens a new socket at once, and the page keeps trying every 15 seconds without it

#### Scenario: Automatic retry
- **WHEN** the view shows "Can't reach this PC" and 15 seconds pass since the last attempt
- **THEN** the page tries again and shows the same panel if it fails

### Requirement: The page SHALL show "Reconnected. Caught up." when the link returns
When a new socket opens after the page showed "Reconnecting…" or "Can't reach this PC", the page SHALL reload the session's saved conversation, add the events the host replays, and then show a bar reading "Reconnected. Caught up." for 3 seconds before removing it. Entries written while the page was away SHALL appear once. The user's own messages and unsent draft SHALL stay as they were.

#### Scenario: Back after a short break
- **WHEN** the page showed "Reconnecting…" and a new socket opens and its first status frame arrives
- **THEN** the view shows "Reconnected. Caught up." and removes it after 3 seconds

#### Scenario: Back after a long break
- **WHEN** the page showed "Can't reach this PC" and Claude wrote two replies meanwhile, and the link returns
- **THEN** both replies are in the conversation once, and the view shows "Reconnected. Caught up."

### Requirement: The unreachable state SHALL be separate from the server banner
The "Reconnecting…" bar and the "Can't reach this PC" panel SHALL be driven only by the frames of this session's socket. The banner that says "Can't reach the server. What you see may be out of date." SHALL stay driven only by the failing queries on screen. Neither SHALL read or change the other's state, and each SHALL clear by its own signal.

#### Scenario: Only the socket is lost
- **WHEN** the session list still refreshes but this session's socket is silent for 60 seconds
- **THEN** the view shows "Can't reach this PC" and no server banner

#### Scenario: Only the queries fail
- **WHEN** the session list fails to refresh but this session's socket keeps receiving frames
- **THEN** the server banner shows and the view shows no reconnecting bar

## MODIFIED Requirements

### Requirement: Opening a session shows its newest history first
Opening a portal session SHALL show its most recent 200 conversation entries, scrolled to the newest, and SHALL load earlier entries when the user scrolls to the top. When earlier entries exist, the top of the conversation SHALL show the line "Showing the last 200 messages" above a "Load earlier" button, and pressing the button SHALL load the next 200 earlier entries and keep the reader's place. Once earlier entries have been loaded the line SHALL be removed, and the button SHALL stay while still earlier entries exist. A viewer that opens or reopens a running session SHALL see every entry written while it was away, taken from the session's saved conversation.

#### Scenario: Long session opens fast
- **WHEN** the user opens a session with 1,000 entries
- **THEN** the newest 200 are shown and earlier ones load as the user scrolls up

#### Scenario: Nothing missed while away
- **WHEN** a phone loses its connection while Claude writes three replies, then reconnects
- **THEN** the view shows all three replies

#### Scenario: The window is named
- **WHEN** the user opens a session with 1,000 entries
- **THEN** the top of the conversation shows "Showing the last 200 messages" and a "Load earlier" button

#### Scenario: Load earlier by button
- **WHEN** the user presses "Load earlier"
- **THEN** the 200 entries before the oldest shown appear above it, the reader's place is kept, and the line "Showing the last 200 messages" is gone

#### Scenario: A short session shows neither
- **WHEN** the user opens a session with 150 entries
- **THEN** the view shows no "Showing the last 200 messages" line and no "Load earlier" button
