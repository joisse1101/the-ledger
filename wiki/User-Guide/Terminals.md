# Guide: Terminals

Start Claude Code sessions from the dashboard and use them in the browser, on the PC or on a paired phone. A session keeps running when you close the page.
The Terminals entry is always there on the PC. On another device it appears only while [Remote mode](../Glossary.md#remote-mode) is on. See [Remote access](Remote-Access.md) to turn it on.

## Start a session

1. Open **Terminals** in the navigation.
2. Choose a project or a worktree in the **Target** list.
3. Click **Start**. The terminal opens.
4. If four sessions already run, the page says the limit is reached. End one first.

A session is plain `claude` in that folder, with your own settings, skills and memories. It refuses tool calls that name a path outside the project, its worktrees and subfolders. This is a guard against mistakes, not a security boundary.

## Use the terminal

Type as you would in any terminal. Slash commands, menus and control keys work.

- The terminal resizes with the window.
- A phone shows a row of extra keys: Esc, Tab, Shift-Tab, Ctrl-C and the arrows. Shift-Tab switches Claude's permission mode.
- If the page shows "Disconnected" with a reason, click **Reconnect**. The recent output comes back.
- If Claude exits, the page shows the exit code and the terminal stops taking keystrokes.

You can open the same session on two devices. Both show the same screen and either can type.

## Open a session from the Live list

When a live session was started from the dashboard, its control panel under **Sessions** has an **Open terminal** button. A session started in your own terminal has none.

## See and end sessions

1. Open **Terminals**. Each row shows the target, start time, who started it, how many viewers it has, and whether it is running or exited.
2. Click **Open** to follow a session.
3. Click **End** on a running row, then **End session** to confirm. Claude and everything it started stop. The row stays listed as exited for a while.

## Pair a phone or another computer

A device other than the PC must be paired once before it can use terminals. Only the PC can approve it.

1. Turn on Remote mode on the PC and sign in on the other device. See [Remote access](Remote-Access.md).
2. On the other device, open **Terminals**, then **Devices**.
3. Type a name for the device and click **Request pairing**. The device shows a six-character code.
4. On the PC, open **Terminals**, then **Devices**.
5. Check that the pending request shows the same code, then click **Approve**. Click **Reject** if the codes differ.
6. The other device moves on by itself once approved. A request that nobody answers expires after ten minutes.

## Remove a device

- On the PC, click **Revoke** next to a device and confirm. Its terminals close at once and its sessions keep running.
- On a paired device, click **Remove this device** next to its own name and confirm. It must pair again to use terminals.

## Checked and unchecked

- Checked: every name above against the page code, and the flows against the page tests.
- Unchecked: the pages were not tried in a real browser, on a real phone, or against a running session host.
- Unchecked: where the key lives in a real browser. The code stores it in IndexedDB, and the tests replace IndexedDB with a fake.

## More detail

- [Frontend: terminals pages](../Frontend/Terminals-Page.md) explains the pages.
- [Security](../Backend/Security.md#device-pairing) explains pairing.
- [API routes](../Backend/API-Routes.md#terminals-portal-sessions) lists the terminal routes.
