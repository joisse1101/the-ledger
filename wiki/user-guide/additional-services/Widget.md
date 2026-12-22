# Guide: Desktop widget

Keep your live sessions in a small floating window above your other windows, and get a reminder to take a break.
The widget runs on Windows only. It talks to the Ledger on your PC and nothing else.

## Start the widget

1. Run `.\Start-Ledger.ps1`. It starts the widget with the dashboard. See [Getting started](../Getting-Started.md).
2. Or run `.\Install-Ledger.ps1`, accept the widget shortcut, then open "Ledger Widget" from your desktop.
3. To start it when you sign in to Windows, accept the autostart question in the installer.
4. A second launch just brings the running widget forward.

## Read the list

1. Look at the top bar. It shows a summary of the live sessions.
2. Read one row per session, with its project and branch, and its context size. See [Live sessions](../navigating-the-ledger/Live-Sessions.md) for what context means.
3. Read a number such as `+2.1k` and an arrow as how much the context grew or shrank since the last response.
4. Read `--` as "not known".
5. Read a coloured dot at the left of a row as the compact grade: green is fine, amber is "should compact", red is "needs compact". A hollow dot means the session is idle. See [Compact](../../Glossary.md#compact).
6. Read a warm background as a prompt waiting on you. The widget never shows the prompt itself. Answer it in the terminal or the dashboard.
7. If the widget shows an offline state, the backend is not running. It recovers by itself when the backend returns.

## Use the buttons

1. Click a row to open or focus that session's repository in your editor.
2. Click the **Auto** button at the end of a row to turn [auto-approve](../../Glossary.md#auto-approve) on or off for that session. It appears only after the dashboard has seen a relayed prompt.
3. Click **Remote** to turn [Remote mode](../../Glossary.md#remote-mode) on or off. Hover it while it is on to see the sign-in QR code, the address and the time left.
4. Click **More** (⋯) to open a small menu under the widget. Click **More** again, or anywhere else, to close it.
5. In the menu, click **AFK** to make the chime sounds play even while you use the PC. See [Notifications](Notifications.md). The item shows only when the chime hooks are installed, and the break countdown looks dimmed while AFK is on.
6. In the menu, use **−** and **+** next to **Opacity** to make the window's background more or less see-through, 10% a click. Text stays solid.
7. In the menu, click **Open the Ledger** to open the dashboard. Hover it to see your GitHub projects with open issue and pull request counts.
8. In the menu, click **…I'm WORKING 😰** for a joke usage-limits window. Its numbers are made up and it sends nothing anywhere. Drag its bars, press **Reset for free** for a new message, and close it with ×.
9. Click the dash button to collapse the widget to one line, and again to expand it.
10. Drag the window to move it. It remembers where you left it.
11. Right-click the tray icon for **Open Ledger**, **Start backend**, show or hide, and **Quit**.

## Get a reminder

When a reminder you set on a note becomes due, the widget shows one amber line above the session list, and Windows shows a notification titled "Reminder · The Ledger". You set a reminder when you add a note in the dashboard.

1. Read the line: "Due today" (or "Overdue" if it was due on an earlier day) and the note text.
2. Click **Done** to clear the reminder everywhere. The line, the notification and the Timeline's Due today card all go.
3. Click **Snooze**, then **1 hour** or **Tomorrow 08:00**, to bring it back later.
4. In the notification, press **Done** or **Snooze 1 hour**. Clicking the notification itself brings the widget forward.
5. A due reminder notifies once. If you restart the widget while it is still due, it may notify again.

The widget reads reminders only from the Ledger on your PC.

## Take a break

1. Read the countdown at the left of the top bar. It shows the time to the next break as minutes and seconds.
2. Read a paused look as AFK being on. The count only advances while AFK is off.
3. When the count ends, a break window opens above your other windows. It does not take the keyboard.
4. Read the workout's name. Nothing plays yet.
5. Click **Start** to play the workout, a video or a series of timed images.
6. Click **Skip** to get a different workout. It waits for **Start** again.
7. Click **Close** to finish. The count starts again from zero.
8. If there are no workouts, the window says so and only **Close** works.

To change the break length, or to add your own workout videos and images, see [Settings](../navigating-the-ledger/Settings.md).

## Checked and unchecked

- Checked: control names (**Auto**, **Remote**, **More**, **AFK**, **Opacity**, **Open the Ledger**, **Open Ledger**, **Start**, **Skip**, **Close**) against `widget/src/renderer/index.html`, `widget/src/renderer/menu.html`, `widget/src/renderer/usage.html`, `widget/src/renderer/view.ts` and `widget/src/renderer/breakView.ts`, and the behaviour against `openspec/specs/desktop-widget/spec.md` and `openspec/specs/break-timer/spec.md`.
- Unchecked: the tray menu item names, taken from [Widget](../../contributing/services/Widget.md) and the spec, not from the tray source.
- Unchecked: the shortcut's exact name "Ledger Widget", taken from [Widget](../../contributing/services/Widget.md).
- Unchecked: the break window's button after a workout finishes. The source shows "Play again" in place of **Start**.
- Unchecked: the widget was not launched, so nothing here was seen on screen.

## More detail

- [Widget](../../contributing/services/Widget.md) explains how the widget is built.
- `openspec/specs/desktop-widget/spec.md` and `openspec/specs/break-timer/spec.md` hold the requirements.
