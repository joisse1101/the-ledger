## MODIFIED Requirements

### Requirement: Other devices reach portal sessions only while Remote mode is ready
A device other than the machine running the app SHALL be able to list, start, open, send to, answer prompts in, or end a portal session only while Remote mode is ready and only as a paired device. When Remote mode turns off, every connection to a portal session from another device SHALL close at once, and the sessions SHALL keep running. The machine's own browser SHALL always have access. A page that cannot be used for either reason SHALL say why on screen instead of redirecting: an unpaired device SHALL see "This device isn't paired yet" with a "Pair this device" button, and a device while Remote mode is off SHALL see "Remote access is off" with a "Back to Live" button.

#### Scenario: Remote mode turns off
- **WHEN** a paired phone has a conversation open and Remote mode turns off
- **THEN** the phone's connection closes and the session keeps running on the PC

#### Scenario: Unpaired device refused
- **WHEN** a device with a valid access token but no pairing asks to start or open a session
- **THEN** the request is refused and the device is offered pairing

#### Scenario: Unpaired device sees the pairing screen
- **WHEN** an unpaired device opens Terminals or a session address while Remote mode is on
- **THEN** it sees "This device isn't paired yet", "Pair it with your PC to use terminals from here." and a "Pair this device" button that opens device pairing

#### Scenario: Remote mode off shows a screen
- **WHEN** a device other than the PC opens Terminals while Remote mode is off
- **THEN** it sees "Remote access is off" and "Terminals on other devices need Remote mode. Turn it on from Settings on the PC, then reload this page." and a "Back to Live" button, and it is not redirected

#### Scenario: PC's own browser
- **WHEN** Remote mode is off and the PC's own browser opens a portal session
- **THEN** the conversation opens

### Requirement: Live and recently ended sessions are listed
The Terminals list SHALL show every live Claude Code session, including those started in the user's own terminal, as well as portal sessions. A session that stops being live SHALL stay listed as exited, with when it ended, for at least ten minutes. The app SHALL remember such sessions in memory only, so a backend restart forgets those not run by a portal session. A session without a portal terminal SHALL show no exit code. On a tablet or desktop the list SHALL be the sessions rail of the Terminals shell and SHALL stay visible while a session is open; its heading SHALL read "Terminals". When no session is listed, the shell SHALL show the empty state instead of the rail's rows.

#### Scenario: Terminal-started session is listed
- **WHEN** the user starts `claude` in their own terminal
- **THEN** the session appears in the Terminals list as running, marked as started outside the portal

#### Scenario: Ended session stays listed
- **WHEN** a session started in the user's own terminal ends
- **THEN** it stays in the list as exited with its end time for at least ten minutes, then disappears

#### Scenario: Backend restart forgets ended terminal sessions
- **WHEN** the backend restarts after a terminal-started session ended
- **THEN** that session is no longer listed

#### Scenario: Rail beside an open session
- **WHEN** the user opens a session on a desktop-width screen
- **THEN** the list stays on the left and the session fills the right column

## ADDED Requirements

### Requirement: The Terminals page SHALL be a two-column shell on a desktop
At 1024 px and wider, the Terminals pages SHALL show the sessions rail in a left column and the open session, or a message, in a right column. Choosing a row in the rail SHALL open that session in the right column without leaving the shell, and the address SHALL change to that session's address so it can be opened again or shared with the same device. The rail SHALL end with a "Paired devices" link that opens the devices page in the right column.

#### Scenario: Open a session from the rail
- **WHEN** the user picks a session in the rail at 1440 px wide
- **THEN** the session opens on the right, the rail stays, and the picked row is marked as the open one

#### Scenario: Reload keeps the session open
- **WHEN** the user reloads the page while a session is open
- **THEN** the same session opens in the right column with the rail beside it

#### Scenario: Devices page inside the shell
- **WHEN** the user picks "Paired devices" in the rail
- **THEN** the devices page shows in the right column and no session is marked open

### Requirement: The Terminals page SHALL be a strip and a drawer on a tablet
Between 640 px and 1023 px wide, the Terminals pages SHALL show a slim strip of status dots, one per listed session, beside the open session. Choosing the strip's menu button SHALL open the sessions rail as a drawer over the session, and choosing a row, the scrim or Esc SHALL close it. The drawer SHALL hold the same rows, "New session" button and "Paired devices" link as the desktop rail. The strip SHALL keep the one dot shape and colour per state that the rail rows use.

#### Scenario: Open the drawer
- **WHEN** the user chooses the strip's menu button on a tablet while a session is open
- **THEN** the sessions rail opens as a drawer over the session

#### Scenario: Pick a row in the drawer
- **WHEN** the user picks a session row in the open drawer
- **THEN** the drawer closes and that session is shown

#### Scenario: Dot opens its session
- **WHEN** the user taps a status dot in the strip
- **THEN** that session opens without opening the drawer

### Requirement: The Terminals page SHALL show an empty state when there are no sessions
When no session is listed, the Terminals page SHALL show "No terminals yet", the sentence "Claude sessions you start here run on this PC. They keep going when you close this page.", a "New session" button and a "Resume a past session in Manage Sessions" link to the Manage Sessions page. On a tablet and a desktop this SHALL fill the session column, and the rail's own "New session" button SHALL be quiet so the page has one primary action.

#### Scenario: First visit
- **WHEN** the user opens Terminals and no session is listed
- **THEN** "No terminals yet" shows with a primary "New session" button and the Manage Sessions link, and the rail shows "No sessions yet."

#### Scenario: Link to Manage Sessions
- **WHEN** the user chooses "Resume a past session in Manage Sessions"
- **THEN** the Manage Sessions page opens

### Requirement: The Terminals page SHALL ask the user to pick a session when none is open
When sessions are listed but none is open on a tablet or desktop, the session column SHALL show "Pick a session". When at least one session is waiting for the user, it SHALL add "One of your sessions is waiting for you." and a button "Open <name>" for the first waiting session in the rail's order.

#### Scenario: Sessions exist, none open
- **WHEN** the user opens `/terminals` on a desktop and sessions are listed, none waiting
- **THEN** the right column reads "Pick a session"

#### Scenario: One is waiting
- **WHEN** a session is waiting for the user and none is open
- **THEN** the right column also reads "One of your sessions is waiting for you." with a button "Open <name>" that opens it
