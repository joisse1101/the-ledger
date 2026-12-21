# Guide: Terminals

Start Claude Code sessions from the dashboard and use them in the browser, on the PC or on a paired phone. A session keeps running when you close the page.
The Terminals entry is always there on the PC. On another device it appears only while [Remote mode](../../Glossary.md#remote-mode) is on. See [Remote access](Remote-Access.md) to turn it on.

## Start a session

1. Open **Terminals** in the navigation.
2. Choose the **Project**.
3. Choose the **Worktree**. A worktree is a separate working copy of the project, so a task does not disturb your main copy. Pick **Project folder** to work in the project itself. Pick one of its worktrees to work there.
4. Choose **Ask before**, which says when Claude asks first: **Ask each time**, **Accept edits** or **Plan only**. On the PC there is also **Auto-approve**, where Claude asks nothing. It is not offered on other devices.
5. Click **Start**. A "Starting…" row shows with the project's name while the session starts, and the terminal opens when it is ready. Click **Cancel** on the row to stop waiting.
6. If the start fails, the **New session** window opens again with your choices kept, a sentence saying why (the folder is gone, the worktree name is taken, or the limit is reached) and **Try again**.

**New session** opens as a window on a wide or medium screen and as a sheet from the bottom edge on a phone. It starts a new conversation. To carry on an earlier one, use **Resume** on its row (see below). If that conversation is still open in a Claude of your own, a window guides you to exit it first, then resumes it here.

The list shows "N of M sessions running on this PC" under **New session**. When as many sessions run as the limit allows, **New session** and every **Resume** are greyed out and the page says "You have reached the limit of running sessions. End one to start another." On the PC it adds a link to the Terminals section of Settings, where you can raise the limit. Other devices do not see the link, because only the PC can change the limit.

A session is plain `claude` in that folder, with your own settings, skills and memories. It refuses tool calls that name a path outside the project, its worktrees and subfolders. This is a guard against mistakes, not a security boundary.

If a start or a resume says the session host is out of date, restart the app (run Stop-Ledger, then Start-Ledger).

## Start in a new worktree

1. Choose the **Project**, then choose **+ new…** in the **Worktree** list. A **Name** and a **Type** box appear.
2. Type a name, such as `login-fix`. Use letters, digits, `-` or `_`, up to 60 characters.
3. Keep the type (`feat` by default) or type another, such as `fix`. Use up to 20 letters, digits, `-` or `_`, and do not start with `-`.
4. Choose **Ask before** and click **Start**.

The app creates the folder `.trees/<name>` inside the project, on a new branch called `<type>/<name>`, then starts Claude there. The page tells you if the folder or branch already exists, or if git refuses. If Claude fails to start after the worktree was made, the worktree stays and the message gives its folder.

## Use the terminal

Type as you would in any terminal. Slash commands, menus and control keys work.

- The terminal resizes with the window.
- A phone shows a row of extra keys: Esc, Tab, Ctrl-C and a keyboard button. The keyboard button opens a box for typing or pasting longer text: **Send** types it and presses Enter, **Insert** types it without Enter, and **Cancel** keeps what you wrote for next time.
- If the page shows "Disconnected" with a reason, click **Reconnect**. The recent output comes back.
- If Claude exits, the page shows the exit code and the terminal stops taking keystrokes.

The session page's header shows the session's name, branch and worktree, and the model Claude is using. The model appears after Claude's first reply. On a phone the header shows the worktree and model under the name. Tap the info button to open **Session details**: the folder, worktree, branch, model, permission mode and start time. A strip under the header shows two of your terminals, with the open one always included, and a "…" chip that opens the full list when more run. While Claude is idle, a row of quick replies (Continue, Summarize, Run the tests and "/ Commands") sits above the message box. A chip fills the box and never sends; tap **Send** yourself.

You can open the same session on two devices. Both show the same screen and either can type.

## Background tasks

When Claude starts work in the background, such as a long command or a helper agent, a bar above the conversation says "N background tasks" and counts them, for example "1 failed · 1 running · 1 done". Click the bar to open the list. The first row is Main, your own conversation. The tasks follow in the order they started, each with its name, start time, state and description. A failed task shows a cross and the word Failed.

The list holds up to 20 tasks, and finished ones stay until the session ends. If more than 20 run at once, the extra ones are not listed and the list ends with a line saying how many. When the session ends or crashes, tasks still running show as Unfinished, because they stopped with it. The list is for reading only.

## Open or resume a session from the Live list

When a live session was started from the dashboard, its control panel under **Sessions** has an **Open terminal** button. A session started in your own terminal has a **Resume** button instead. Because that Claude is still running, Resume opens a window that guides you to exit it first (type `/exit`, or press `Ctrl+C` twice). Once it has ended, **Resume in Ledger** continues the same conversation in the dashboard.

## See, resume and end sessions

1. Open **Terminals**. Besides the sessions started here, the list shows sessions running in your own terminal and sessions that ended in the last ten minutes. Each row shows its name, start time and whether it is running or exited.
2. Click **Open** on a running dashboard session to follow it.
3. Click **Resume** on an exited row, or on a row started in your own terminal, to continue that conversation in the dashboard. For a row that still runs in your own terminal, a window guides you to exit Claude there (type `/exit`, or press `Ctrl+C` twice); **Resume in Ledger** turns on once it has ended. The button is greyed out, with a reason on hover, when the session's folder no longer exists.
4. Click **End** on a running dashboard row, then **End session** to confirm. Claude and everything it started stop. The row stays listed as exited for a while.

Resume works only for sessions in your listed projects and their worktrees. The list of ended sessions is kept in memory for ten minutes and is cleared when the app restarts. Occasionally a continued or resumed session that ran very briefly shows twice for up to ten minutes. Both rows are harmless.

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
- Unchecked: Continue, Resume and new worktrees were not tried against a real Claude Code and a real repository. They are covered by tests with fakes.
- Unchecked: where the key lives in a real browser. The code stores it in IndexedDB, and the tests replace IndexedDB with a fake.

## More detail

- [Frontend: terminals pages](../../contributing/frontend/Terminals-Page.md) explains the pages.
- [Security](../../contributing/backend/Security.md#device-pairing) explains pairing.
- [API routes](../../contributing/backend/API-Routes.md#terminals-portal-sessions) lists the terminal routes.
