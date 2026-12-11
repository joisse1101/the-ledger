# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: Hovering the Ledger button shows the projects' open issues and pull requests`
- TO: `### Requirement: Hovering Open the Ledger shows the projects' open issues and pull requests`

## MODIFIED Requirements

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

## ADDED Requirements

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
