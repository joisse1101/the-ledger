# desktop-widget Specification

## Purpose

Keeps the user's live Claude Code sessions, with each session's context size and any waiting prompt, visible at all times in a small floating window on the Windows desktop, started with one click or at logon without launching the dashboard's frontend or gateway.

## Requirements

### Requirement: Widget floats above other windows
The widget SHALL be a small frameless window that stays above other application windows, can be dragged to any position, and has a single instance per user session. Its last position SHALL be restored the next time it starts. The widget SHALL provide a way to collapse it to a compact form and expand it again. The stable copy's widget and a dev copy's widget SHALL count as separate instances, so one of each can run at the same time.

#### Scenario: Always visible
- **WHEN** the user focuses another application's window
- **THEN** the widget remains visible above it

#### Scenario: Position is remembered
- **WHEN** the user moves the widget, quits it, and starts it again
- **THEN** it appears at the position the user left it

#### Scenario: Second launch
- **WHEN** the widget is already running and the user launches it again
- **THEN** no second widget appears and the existing one is brought forward

#### Scenario: Stable and dev widgets together
- **WHEN** the stable copy's widget is running and a dev copy's widget is launched
- **THEN** both widgets run, each showing its own copy's backend, and the stable widget is not brought forward or closed

### Requirement: Widget lists live sessions
The widget SHALL list the live sessions the backend reports, one row each, showing the project name and branch, and SHALL keep the list current without user action. A session that stops being live SHALL leave the list. When there are no live sessions the widget SHALL say so.

#### Scenario: Session appears and disappears
- **WHEN** a Claude Code session starts, and later ends
- **THEN** its row appears in the widget within a few seconds of starting and is gone within a few seconds of ending

#### Scenario: No live sessions
- **WHEN** the backend reports no live sessions
- **THEN** the widget shows that there are none instead of an empty window

### Requirement: Each row shows the session's context size
Each row SHALL show the session's context size, using the same value and the same formatting as the Live sessions table and the toast context line, together with the change since the previous response and a direction marker when the session has at least two responses. The widget SHALL show absolute token counts only, with no percentage, window size or threshold. When the size is unavailable the row SHALL show `--` and otherwise render normally.

#### Scenario: Same figure as the Live table
- **WHEN** a session's Context cell in the Live table shows `394k`
- **THEN** its widget row shows `394k` at the same moment

#### Scenario: Growth marker
- **WHEN** the latest response's context is 2,100 tokens larger than the previous one's
- **THEN** the row shows an upward marker and `+2.1k` next to the size

#### Scenario: Context shrinks after compaction
- **WHEN** the latest response's context is smaller than the previous one's
- **THEN** the row shows a downward marker and the size of the decrease

#### Scenario: Size unavailable
- **WHEN** a session has no response yet or its record is unreadable
- **THEN** its row shows `--` and the other rows are unaffected

#### Scenario: No percentages
- **WHEN** any row is displayed
- **THEN** no value is presented as a percentage of a limit and no limit is shown

### Requirement: Rows flag a waiting prompt
A row for a session whose status is `needs-you` SHALL be shown in a distinct highlight colour with a small status icon. The widget SHALL NOT display the prompt's content and SHALL NOT offer to approve, deny or answer an individual prompt. Its only approval-related control is the per-session auto-approve button.

#### Scenario: Prompt is waiting
- **WHEN** a live session has a pending prompt
- **THEN** its row is highlighted and shows no prompt text and no approve, deny or answer controls

#### Scenario: Prompt answered elsewhere
- **WHEN** the prompt is answered in the terminal or the dashboard
- **THEN** the highlight is gone at the next refresh

### Requirement: Clicking a row opens the session's repo window
Clicking a session's row SHALL open or focus the editor window for that session's repository, the same action a toast click performs. If it fails because the session is no longer live, the widget SHALL show a brief message and otherwise keep working.

#### Scenario: Click focuses the window
- **WHEN** the user clicks a live session's row and an editor window for its repo is open
- **THEN** that window is focused

#### Scenario: Click opens the window
- **WHEN** the user clicks a row and no editor window for its repo is open
- **THEN** a new editor window for the repo opens

#### Scenario: Session ended before the click
- **WHEN** the session ended between the last refresh and the click
- **THEN** the widget shows a brief message and the list refreshes

### Requirement: Widget reports an unreachable backend
When the backend cannot be reached, the widget SHALL show an offline state in place of the list, keep retrying, and recover on its own when the backend returns. It SHALL NOT show stale rows as if they were current.

#### Scenario: Backend is down
- **WHEN** the backend is not running
- **THEN** the widget shows that it is offline and no session rows

#### Scenario: Backend comes back
- **WHEN** the backend starts while the widget is showing the offline state
- **THEN** the widget shows the live sessions again without being restarted

### Requirement: Tray menu provides secondary actions
The widget SHALL have a system tray icon whose menu offers: open the Ledger dashboard, start the backend, show or hide the widget, and quit. Opening the dashboard SHALL start the frontend if it is not already running and then open the dashboard in the browser, and SHALL NOT start the gateway. In the stable copy, where the backend serves the page, opening the dashboard SHALL start only the backend if it is not running and open the backend's address. Quitting SHALL close the widget and stop only the processes the widget itself started.

#### Scenario: Open the dashboard on demand
- **WHEN** the user chooses "Open Ledger" while the frontend is not running
- **THEN** the frontend is started and the dashboard opens in the browser, and the gateway container is not started

#### Scenario: Frontend already running
- **WHEN** the user chooses "Open Ledger" while the frontend is already running
- **THEN** the dashboard opens in the browser and no second frontend is started

#### Scenario: Open the dashboard in the stable copy
- **WHEN** the user chooses "Open Ledger" in the stable copy's widget
- **THEN** the dashboard opens at the backend's address and no separate frontend process is started

#### Scenario: Quit leaves foreign processes alone
- **WHEN** the backend was already running before the widget started and the user quits the widget
- **THEN** the backend keeps running

#### Scenario: Quit stops what the widget started
- **WHEN** the widget started the backend and the user quits the widget
- **THEN** that backend process is stopped

### Requirement: One-click startup brings up only what the widget needs
A start script SHALL start the backend with no visible console window, only if it is not already running, and then launch the widget. It SHALL NOT start the frontend or the gateway container. Before launching it SHALL check that the widget's packages and Electron binary are actually present and current, install or rebuild them when they are not, and stop with an error when that fails. It SHALL use the same backend and frontend ports as the main start command. The project SHALL provide a way to create a desktop shortcut that runs it, and a way to enable and disable running it at logon.

#### Scenario: Cold start from the shortcut
- **WHEN** nothing is running and the user runs the desktop shortcut
- **THEN** the backend and the widget are running, with no console window left open, and neither the frontend nor the gateway is running

#### Scenario: Backend already running
- **WHEN** the backend is already running and the user runs the shortcut
- **THEN** only the widget is started, and no second backend is started

#### Scenario: Widget dependencies empty or incomplete
- **WHEN** the widget's packages folder exists but is empty, or the Electron binary is missing, and the user runs the shortcut
- **THEN** the missing pieces are installed first and the widget then starts

#### Scenario: Same ports as the main start
- **WHEN** the main start command has chosen and saved the backend port and the user runs the shortcut
- **THEN** the widget uses that port

#### Scenario: Logon autostart
- **WHEN** logon autostart is enabled and the user signs in
- **THEN** the backend and widget start without further action

#### Scenario: Autostart disabled
- **WHEN** the user disables logon autostart
- **THEN** nothing starts at the next sign-in, and the desktop shortcut keeps working

### Requirement: Widget reaches the backend as a local client only
The widget SHALL talk to the backend only over the loopback interface, SHALL NOT require or store the access token, and SHALL NOT expose any listening port of its own.

#### Scenario: Loopback only
- **WHEN** the widget is running
- **THEN** its requests go to the backend on this machine and it listens on no network port

### Requirement: Widget can turn Remote mode on and off
The widget SHALL have a Remote mode toggle that turns the app's Remote mode on or off through the
backend, with the same effect as the toggle on the Ledger's Live list, including starting what is
needed for other devices to connect and closing it again when turned off. The widget SHALL start
neither the container runtime nor the gateway itself. The toggle SHALL show Remote mode's state
(off, starting, ready, or failed) without needing a hover, and SHALL stay in step with changes made
elsewhere, such as from the Ledger or by Remote mode's expiry.

#### Scenario: Turn on from the widget
- **WHEN** the user turns the widget's Remote mode toggle on while the gateway is stopped
- **THEN** the toggle shows starting, then ready once other devices can connect

#### Scenario: Turn off from the widget
- **WHEN** the user turns the toggle off
- **THEN** Remote mode is off and the gateway is stopped, as if turned off in the Ledger

#### Scenario: Changed elsewhere
- **WHEN** Remote mode is turned on or off in the Ledger, or expires after its configured time
- **THEN** the widget's toggle shows the new state within a few seconds

#### Scenario: Cannot start
- **WHEN** Remote mode fails to start
- **THEN** the toggle shows failed and the reason is available in the tooltip

### Requirement: Hovering the Remote button shows Remote mode status and the sign-in code
While Remote mode is starting, ready, or failed, hovering the widget's Remote button SHALL show a
small tooltip window next to the widget, without resizing the widget and without taking focus. It
SHALL show a message for the current step while starting, such as starting Docker or starting the
gateway, and the reason when failed. When ready it SHALL show the scannable sign-in code on an
opaque background that does not follow the widget's transparency setting, the gateway's address
under it without the token, and the time left. It SHALL hide when the pointer leaves, and SHALL
appear by itself for a few seconds when Remote mode becomes ready. While Remote mode is off,
hovering the Remote button SHALL show no code. Hovering the More menu's Open the Ledger item SHALL
NOT show Remote mode status or the sign-in code.

#### Scenario: Hover while ready
- **WHEN** Remote mode is ready and the user hovers the Remote button
- **THEN** the tooltip shows the scannable code, the address under it without the token, and the
  time left, and it disappears when the pointer leaves

#### Scenario: Hover while starting
- **WHEN** Remote mode is starting and the user hovers the Remote button
- **THEN** the tooltip shows what is being started, and no code

#### Scenario: Appears on ready
- **WHEN** Remote mode becomes ready
- **THEN** the tooltip appears by itself for a few seconds so the code can be scanned, then hides

#### Scenario: Off
- **WHEN** Remote mode is off and the user hovers the Remote button
- **THEN** no code is shown

#### Scenario: Ledger button does not show the code
- **WHEN** Remote mode is ready and the user hovers Open the Ledger in the More menu
- **THEN** the sign-in code is not shown

#### Scenario: Transparent widget
- **WHEN** the widget's transparency is set low
- **THEN** the code is still drawn on an opaque background and stays scannable

### Requirement: Rows have an auto-approve button
Each live session row SHALL have a button at its right end that turns the session's auto-approve on or
off through the app, shown as on or off. Pressing it SHALL NOT open the session's repo window. The
button SHALL be shown only once the app reports that a prompt has been relayed since it started, and
SHALL reflect the state set from the Ledger within a refresh. Its hover text SHALL say what a click
does.

#### Scenario: Turn on from the widget
- **WHEN** the user presses an off auto-approve button on a row
- **THEN** auto-approve is on for that session, the button shows on, and the repo window is not opened

#### Scenario: Turn off from the widget
- **WHEN** the user presses an on auto-approve button
- **THEN** auto-approve is off for that session and the button shows off

#### Scenario: Hook not seen yet
- **WHEN** the app reports that no prompt has been relayed since it started
- **THEN** no row shows an auto-approve button

#### Scenario: Changed in the Ledger
- **WHEN** auto-approve is switched for a session in the Ledger
- **THEN** that row's button shows the new state at the next refresh

### Requirement: Rows show a compact-state dot
Each session row SHALL show a dot to the left of the row's content, coloured by the session's compact grade, using the same grade the Live sessions list uses: green for `ok`, amber for `should` and red for `needs`. The dot SHALL be drawn at full opacity regardless of the widget's transparency setting. When the session's status is `idle`, the dot SHALL be drawn as a hollow ring in the same colour instead of a filled dot. A session with no grade SHALL show no dot but keep its row aligned with the other rows. The dot SHALL carry no text, and clicking the row SHALL behave as before.

#### Scenario: Fresh session
- **WHEN** a live session is graded `ok`
- **THEN** its row shows a filled green dot at its left

#### Scenario: Should compact
- **WHEN** a live session is graded `should`
- **THEN** its row shows a filled amber dot at its left

#### Scenario: Needs compact
- **WHEN** a live session is graded `needs`
- **THEN** its row shows a filled red dot at its left

#### Scenario: Idle session
- **WHEN** a session graded `needs` has status `idle`
- **THEN** its dot is a hollow red ring

#### Scenario: Same grade as the Live list
- **WHEN** the Live sessions list shows a "Should compact" pill for a session
- **THEN** that session's widget dot is amber at the same moment

#### Scenario: No grade
- **WHEN** a session has no grade
- **THEN** its row shows no dot and its name stays aligned with the other rows

### Requirement: Row tints follow the widget's transparency setting
The highlight colours that tint a row (a waiting prompt, a finished session, an error status) SHALL follow the widget's transparency setting in the same way the widget's background does, while the row's text and the compact-state dot stay fully opaque.

#### Scenario: Transparent widget
- **WHEN** the widget's transparency is set low and a row is tinted
- **THEN** the tint is as see-through as the widget's background, the row's text is fully readable, and the dot is fully opaque

#### Scenario: Solid widget
- **WHEN** the widget is fully opaque
- **THEN** tinted rows look the same as before

### Requirement: Hovering Open the Ledger shows the projects' open issues and pull requests
Hovering the More menu's Open the Ledger item SHALL show a tooltip window beside the menu, not
covering it, without resizing the widget and without taking focus, listing the projects hosted on GitHub. Each
row SHALL show the project's name, its source (GitHub), its open issue count and its open pull
request count, with `--` for a count that is unavailable. Projects SHALL be ordered by open issues
plus open pull requests, most first, a project with unavailable counts after those with counts, and
ties in the order the backend lists them. At most the configured number of projects SHALL be shown
(5 unless set otherwise), followed by a line giving how many more there are. Projects that are not
on GitHub, and projects that are not git repos, SHALL NOT be listed. The tooltip SHALL hide when the
pointer leaves. It SHALL be shown whatever Remote mode's state, on an opaque background that does
not follow the widget's transparency setting.

#### Scenario: Hover shows the top projects
- **WHEN** seven GitHub projects are known, the configured number is 5, and the user hovers Open
  the Ledger
- **THEN** the five with the most open issues plus pull requests are listed, each with its name,
  source, issues and pull requests, followed by "+2 more"

#### Scenario: Non-GitHub and non-repo projects are left out
- **WHEN** a project has no git remote, or its remote is not on GitHub
- **THEN** it is not listed

#### Scenario: Unavailable counts
- **WHEN** a GitHub project's counts cannot be read
- **THEN** its row shows `--` for issues and pull requests and is listed after the projects with counts

#### Scenario: No GitHub projects
- **WHEN** no known project is hosted on GitHub and the user hovers Open the Ledger
- **THEN** the tooltip says there are no GitHub projects

#### Scenario: Leaves with the pointer
- **WHEN** the pointer leaves Open the Ledger
- **THEN** the tooltip hides

#### Scenario: Independent of Remote mode
- **WHEN** Remote mode is off, starting, ready, or failed and the user hovers Open the Ledger
- **THEN** the projects list is shown, not Remote status

### Requirement: The projects list is kept current without delaying the hover
The widget SHALL read the projects' repo info and the configured number at startup, about every
minute, and on every hover of the More menu's Open the Ledger item, and SHALL NOT wait for a read
before showing the tooltip: a hover shows the last known rows at once, and rows that arrive while
the tooltip is open SHALL replace them in place. Before the first read has finished, the tooltip
SHALL say it is loading. When a read fails, the last known rows SHALL stay shown. When no read has
ever succeeded, the tooltip SHALL say the projects could not be loaded. The widget SHALL NOT ask the
backend to rescan or to drop its caches for this. If the configured number cannot be read, the
widget SHALL use 5.

#### Scenario: Hover shows cached rows at once
- **WHEN** the rows were read a minute ago and the user hovers Open the Ledger
- **THEN** the tooltip appears with those rows without waiting, and a read starts in the background

#### Scenario: Newer rows replace the shown ones
- **WHEN** a read finishes while the tooltip is open and the counts changed
- **THEN** the tooltip shows the new counts without being closed

#### Scenario: Before the first read
- **WHEN** the user hovers Open the Ledger before the first read has finished
- **THEN** the tooltip says the projects are loading

#### Scenario: Backend unreachable
- **WHEN** the backend does not answer
- **THEN** the last known rows stay shown, or the tooltip says the projects could not be loaded if there never were any

#### Scenario: Setting unreadable
- **WHEN** the configured number cannot be read
- **THEN** at most 5 projects are shown

### Requirement: Widget has an AFK switch for the session chimes
The widget's More menu SHALL have an AFK item that turns the session chimes' AFK switch on or off, shown as on or off by a state dot without needing a hover. Turning it on SHALL make the chimes play even while the user is active. It SHALL turn itself off after the AFK duration set in the Ledger's Settings (30 minutes until set), with the item showing off within a few seconds. While AFK is on, the header's break countdown SHALL look dimmed, so the state shows with the menu closed.

#### Scenario: Turn on from the widget
- **WHEN** the user presses the AFK item while it is off
- **THEN** the item shows on, the countdown dims, and the chimes play for new alerts even if the user keeps using the PC

#### Scenario: Turn off from the widget
- **WHEN** the user presses the AFK item while it is on
- **THEN** the item shows off, the countdown is no longer dimmed, and the chimes follow idle time alone again

#### Scenario: Expires by itself
- **WHEN** the AFK duration is the default 30 minutes and the AFK switch has been on for 30 minutes
- **THEN** the item shows off within a few seconds and the chimes follow idle time alone

#### Scenario: Duration changed in Settings
- **WHEN** the AFK duration is set to 10 minutes and the user then turns the AFK item on
- **THEN** the switch turns itself off after 10 minutes, and an AFK switch already on keeps the time it was given

### Requirement: The AFK button appears only when it can work and keeps its state
The More menu's AFK item SHALL be shown only when the chime hooks are installed, SHALL keep its state if the widget is restarted, and SHALL work when the backend is unreachable, using the last AFK duration the widget read or 30 minutes. Its hover text SHALL say what a click does and, while on, the time left.

#### Scenario: Chimes not installed
- **WHEN** the chime hooks are not installed and the user opens the More menu
- **THEN** the menu shows no AFK item

#### Scenario: Widget restarted while on
- **WHEN** the widget is closed and reopened 10 minutes after AFK was turned on
- **THEN** the AFK item shows on with about 20 minutes left

#### Scenario: Backend unreachable
- **WHEN** the backend is not running and the user presses the AFK item
- **THEN** the AFK state still changes and the item shows it

#### Scenario: Backend unreachable and duration never read
- **WHEN** the backend is not running, the widget has never read the AFK duration, and the user turns AFK on
- **THEN** the switch turns itself off after 30 minutes

### Requirement: The break window is separate from the widget's list window
The widget's break window (see the break-timer capability) SHALL be its own window, able to take clicks, and SHALL NOT resize, move, hide or otherwise change the widget's list window or its tooltip window. Closing the break window SHALL NOT quit the widget. The widget SHALL stay a single instance and SHALL listen on no network port because of it.

#### Scenario: List window untouched
- **WHEN** the break window opens, is used and is closed
- **THEN** the widget's list window keeps its position, size, collapsed state and rows throughout

#### Scenario: Closing does not quit
- **WHEN** the user closes the break window
- **THEN** the widget keeps running and its tray icon stays

#### Scenario: Tooltips still work
- **WHEN** the break window is open and the user hovers the Remote button or Open the Ledger
- **THEN** the tooltip appears as it does without the break window

#### Scenario: Collapsed widget still breaks
- **WHEN** the widget is collapsed to its pill or hidden from the tray and the break is due
- **THEN** the break window still opens

### Requirement: The list window shows the time to the next break
The widget's list window SHALL show the time left until the next break, in minutes and seconds, in its top bar, to the left of the Remote button. The value SHALL come from the same count that opens the break window, SHALL stop moving while the AFK switch is on and look paused, and SHALL return to the full break length when the break window is closed. A new break length from Settings SHALL apply to it.

#### Scenario: Counts down
- **WHEN** the widget has counted 18 minutes of work and the break length is 60
- **THEN** the top bar shows about 42:00 and shows one second less each second

#### Scenario: Paused while AFK
- **WHEN** the AFK switch is on
- **THEN** the shown time does not change and looks paused, and it moves again when AFK is turned off

#### Scenario: Restarts on Close
- **WHEN** the user closes the break window
- **THEN** the top bar shows the full break length again

#### Scenario: Due or open
- **WHEN** a break is due or the break window is open
- **THEN** the top bar shows 0:00

#### Scenario: Follows the break length
- **WHEN** the user lowers the break length in Settings
- **THEN** the shown time reflects the new length from the widget's next read of the setting

#### Scenario: Collapsed widget
- **WHEN** the widget is collapsed to its pill
- **THEN** the count keeps running, and the time is shown again when the widget is expanded

### Requirement: The widget lists the same sessions as the Live list
The widget's session list SHALL contain exactly the sessions the Live sessions list shows: running sessions only, one row per session ID, with no spare workers. A session that ends SHALL leave the widget within a few seconds, including a background session.

#### Scenario: Session ends
- **WHEN** a session's process stops, whether or not its registry file is removed
- **THEN** its widget row is gone within a few seconds

#### Scenario: Duplicate session ID
- **WHEN** two running processes report the same session ID
- **THEN** the widget shows one row for it

#### Scenario: Spare worker
- **WHEN** the registry holds a spare worker
- **THEN** the widget shows no row for it

### Requirement: Rows mark background sessions with a pill
A widget row for a background session SHALL show a small "bg" pill after the project name and branch. The pill SHALL be legible on a plain row and on a row tinted for a waiting prompt, an idle session or an error, and SHALL stay readable at any transparency setting. A session of any other kind SHALL show no pill. The pill SHALL carry the hover text "Background session, no window", and clicking the row SHALL behave as before.

#### Scenario: Background session
- **WHEN** a live session's kind is background
- **THEN** its row shows a "bg" pill after the name

#### Scenario: Tinted row
- **WHEN** a background session's row is tinted green because the session is idle
- **THEN** the pill is still readable against the tint

#### Scenario: Interactive session
- **WHEN** a live session's kind is interactive
- **THEN** its row shows no pill and its name stays aligned with the other rows

### Requirement: A dev copy's widget is marked as dev
A dev copy's widget SHALL show a visible dev mark in its window and its tray tooltip, so it can't be
mistaken for the stable copy's widget. The stable copy's widget SHALL show no such mark.

#### Scenario: Dev widget
- **WHEN** a dev copy's widget is running
- **THEN** its window and tray tooltip both show that it is a dev copy

#### Scenario: Stable widget
- **WHEN** the stable copy's widget is running
- **THEN** it shows no dev mark

### Requirement: The expanded header holds four controls of one height
The expanded widget's top bar SHALL show, after the summary, only the break countdown, the Remote button, a More button and the collapse button, in that order. Remote, More and collapse SHALL be the same height. The collapsed pill SHALL be unchanged: the summary and the collapse button only.

#### Scenario: Expanded header
- **WHEN** the widget is expanded
- **THEN** its top bar shows the countdown, Remote, More and collapse, and no brightness, AFK or Ledger button

#### Scenario: Same height
- **WHEN** the expanded header is drawn
- **THEN** Remote, More and collapse are equally tall

#### Scenario: Collapsed pill
- **WHEN** the widget is collapsed
- **THEN** the pill shows the summary and the collapse button, as before this change

### Requirement: The More button opens a menu of the rarely used controls
Pressing More SHALL open a small menu next to the widget, in the hover windows' style, holding in order AFK, Opacity, Open the Ledger and "…I'm WORKING 😰". More SHALL look pressed while it is open. It SHALL close on a second press of More, on collapse, on a click outside the menu and the widget, and after Open the Ledger or "…I'm WORKING" is chosen. It SHALL NOT resize the widget, and SHALL follow it when it moves.

#### Scenario: Click outside
- **WHEN** the menu is open and the user clicks another application's window
- **THEN** the menu closes

#### Scenario: Open and close
- **WHEN** the user presses More, then presses it again
- **THEN** the menu opens with its items and More looks pressed, then the menu closes and More looks normal

#### Scenario: Collapse closes it
- **WHEN** the menu is open and the user collapses the widget
- **THEN** the menu closes

#### Scenario: Open the Ledger
- **WHEN** the user clicks Open the Ledger in the menu
- **THEN** the dashboard opens as the old Ledger button opened it, and the menu closes

#### Scenario: Widget size unchanged
- **WHEN** the menu opens or closes
- **THEN** the widget's position and size do not change

### Requirement: The More menu has one opacity control
The More menu SHALL have an Opacity control made of a −, the current value as a percentage, and a +. Each press SHALL step the widget's background opacity by 10 percentage points, between 10% and 100%, and the value SHALL be kept across restarts as before. Text, dots and row tints' text SHALL stay fully opaque.

#### Scenario: Step down
- **WHEN** the opacity is 100% and the user presses − three times
- **THEN** the control shows 70% and the widget's background is 70% opaque while its text stays solid

#### Scenario: Limits
- **WHEN** the opacity is 10% and the user presses −, or it is 100% and the user presses +
- **THEN** the value stays at 10% or 100%

#### Scenario: Restart keeps it
- **WHEN** the user sets 60% and restarts the widget
- **THEN** the widget opens at 60% and the menu shows 60%

### Requirement: "…I'm WORKING" opens a mock usage window
Choosing "…I'm WORKING 😰" SHALL open a standalone window, about 860 px wide, styled like a settings screen with a title bar holding a close button and a sidebar whose entries carry joke subtitles. Opening it again while it is open SHALL bring the open one forward instead of making a second. The close button SHALL close it without affecting the widget.

#### Scenario: Open
- **WHEN** the user opens the More menu and chooses "…I'm WORKING 😰"
- **THEN** the usage window appears and the menu closes

#### Scenario: Close
- **WHEN** the usage window is open and the user presses its ×
- **THEN** the window closes and the widget keeps running unchanged

#### Scenario: Only one
- **WHEN** the usage window is open and the user chooses "…I'm WORKING 😰" again
- **THEN** the same window comes forward and no second one opens

### Requirement: The usage window's bars are sliders coloured by value
The usage window SHALL show a "Current session" bar and two weekly bars named "Elbow grease" and "Heavy lifting", each with a "% used" label. Each bar SHALL be a slider the user can drag to any whole value from 0 to 100%. A bar SHALL be blue below 70%, amber from 70% and red from 90%, and its slider handle SHALL have the bar's height and colour. The label and colour SHALL follow the value while dragging.

#### Scenario: Drag to amber
- **WHEN** the user drags a bar from 20% to 75%
- **THEN** the label reads "75% used" and the bar is amber

#### Scenario: Colour thresholds
- **WHEN** a bar is at 69%, 70%, 89% and 90% in turn
- **THEN** it is blue, amber, amber and red in turn

#### Scenario: Any value
- **WHEN** the user drags a bar to 0% or to 100%
- **THEN** the bar shows that value and its label follows

### Requirement: The usage window shows fixed joke content
The usage window SHALL show a heading with a plan label ("Your patience level", "Super-human"), a current-session reset time equal to the time it opened plus 2 hours, and a "Limit resets" section that always reads "0 available" with a disabled-looking "Reset for free" button. It SHALL show a spunky message chosen at random each time it opens; pressing the button SHALL replace it with a different message. "For entertainment purposes only" SHALL be visible at its bottom right.

#### Scenario: Reset time
- **WHEN** the usage window opens at 2:15 PM
- **THEN** the current-session bar says it resets at 4:15 PM

#### Scenario: No resets ever
- **WHEN** the usage window is open, whatever the bars show
- **THEN** the resets section reads "0 available" and the button looks disabled

#### Scenario: New message
- **WHEN** the user presses "Reset for free"
- **THEN** a different spunky message replaces the shown one and nothing is reset

#### Scenario: Disclaimer
- **WHEN** the usage window is open
- **THEN** "For entertainment purposes only" is visible at its bottom right

### Requirement: The usage window drags by its title bar and stays reachable
The usage window SHALL be moved by dragging its title bar. Pressing its close button SHALL NOT start a drag. After a drag, enough of the window SHALL remain on a display that its title bar can be grabbed again.

#### Scenario: Drag
- **WHEN** the user drags the title bar
- **THEN** the window follows the pointer

#### Scenario: Close does not drag
- **WHEN** the user presses the × and moves the pointer before releasing
- **THEN** the window does not move

#### Scenario: Dragged off screen
- **WHEN** the user drags the window almost entirely past a screen edge
- **THEN** it ends with its title bar still on a display and reachable

#### Scenario: Not always on top
- **WHEN** the usage window is open and the user switches to another application
- **THEN** that application's window can cover the usage window, and the usage window can be found again from the taskbar

### Requirement: The usage window is local and labelled as a joke
The usage window's numbers SHALL be invented. It SHALL make no network request and SHALL read nothing from and send nothing to the backend or any other service. The widget SHALL keep talking to the backend on loopback only.

#### Scenario: No traffic
- **WHEN** the usage window is opened, its bars dragged and its button pressed
- **THEN** no request is made by the window, and the disclaimer is shown

### Requirement: Row tints follow the session status
A widget row SHALL be tinted by the session's typed status: `needs-you` warm, `your-turn` and `handed-over` green, `working` and `working-in-background` untinted. A row with no readable status SHALL be untinted and show no badge or raw word. A session that is Quiet SHALL get an amber tint and a warning icon. No row SHALL be tinted red because of its status. Each tinted row SHALL carry a small icon and its status word on hover, and a `working-in-background` row SHALL carry the layered icon, not the "bg" pill, which keeps meaning a window-less session kind. The widget SHALL list running sessions only.

#### Scenario: Background shell
- **WHEN** a session's status is `working-in-background`
- **THEN** its row is untinted and shows the layered icon

#### Scenario: Quiet
- **WHEN** a working session has been Quiet for 32 minutes
- **THEN** its row is amber with the warning icon and the hover text "Quiet for 32 min"

#### Scenario: Unknown status
- **WHEN** a session reports a status the Ledger does not list
- **THEN** its row is untinted and shows no status icon, word or raw text

### Requirement: Widget shows a due reminder
The widget SHALL show one line for a due reminder, with its text, Done and Snooze, and SHALL raise one Windows notification for it, also with Done and Snooze. Done SHALL clear the reminder everywhere. Snooze SHALL offer one hour or tomorrow at 08:00. The widget SHALL read reminders only from this PC's backend.

#### Scenario: Due line
- **WHEN** a reminder becomes due while the widget runs
- **THEN** the widget shows its line and one notification appears

#### Scenario: Done clears
- **WHEN** the user presses Done on the widget line
- **THEN** the line and the Timeline's Due today card both go

#### Scenario: Notified once
- **WHEN** the same due reminder is still due on the next poll
- **THEN** no second notification appears

### Requirement: The More menu ends with a read-only version line
The More menu SHALL end with a thin rule and one muted line, after the status row, that is not an action and cannot be focused or clicked as one. It SHALL show a small dot, the kind ("Installed" or "Checkout") and the version ("not versioned" for a checkout); the words carry the state, the dot only repeats it. Hovering SHALL show a tooltip: for an installed copy the version and short commit, otherwise a short sentence saying what the copy is.

#### Scenario: Installed copy
- **WHEN** the menu is opened for an installed copy whose version is `v1.0.0`
- **THEN** the last line reads "Installed" and `v1.0.0`, and hovering it shows "Installed copy, v1.0.0, commit 4491750"

#### Scenario: Checkout
- **WHEN** the menu is opened for a checkout
- **THEN** the last line reads "Checkout" and "not versioned", and hovering it shows "Source checkout, not the installed release"

#### Scenario: Not an action
- **WHEN** the user clicks the line or tabs through the menu
- **THEN** nothing happens on click and the line never takes focus

### Requirement: The version line is right without the backend and fits the menu
The line's kind ("Installed" or "Checkout") SHALL come from the widget's own configuration, so it is right even when the backend does not answer. When an installed copy's version cannot be read, the line SHALL show "unknown" as its version. The menu window SHALL be tall enough for the line, with or without the AFK item.

#### Scenario: Height with and without AFK
- **WHEN** the AFK item is shown or hidden
- **THEN** the menu window height still fits every row including the version line

#### Scenario: Backend not answering
- **WHEN** the backend does not answer and the copy is installed
- **THEN** the line shows "Installed" and "unknown"

#### Scenario: Checkout with the backend not answering
- **WHEN** the backend does not answer and the copy is a checkout
- **THEN** the line still reads "Checkout" and "not versioned"
