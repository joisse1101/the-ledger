# Frontend: terminals pages

This page explains how the Terminals pages are built: the session list, the terminal view, the devices tab and the `deviceAuth` module they rely on. Read it before changing them. Remote mode is defined in the [Glossary](../../Glossary.md#remote-mode).

> Requirements live in the [browser-terminal](../../../openspec/specs/browser-terminal/spec.md) and [device-pairing](../../../openspec/specs/device-pairing/spec.md) specs. This page describes how the code meets them, not what they must do. The routes are in [API routes](../backend/API-Routes.md#terminals-portal-sessions) and the proof rules in [Security](../backend/Security.md#device-pairing).

## Where the code is

- `web/src/pages/TerminalsLayout.tsx` is the shell, chosen by width (see [Shell by width](#shell-by-width)); on a phone it also holds the heading and the Sessions / Devices tabs.
- `web/src/pages/TerminalsIndex.tsx` is what `/terminals` shows with no session open.
- `web/src/pages/TerminalsPage.tsx` is the phone's session list (the index child on a narrow screen).
- `web/src/pages/TerminalViewPage.tsx` is the terminal (`/terminals/:id`).
- `web/src/pages/DevicesPage.tsx` is the devices tab (`/terminals/devices`).
- `web/src/components/terminals/PairingFlow.tsx` is the pairing form and waiting screen.
- `web/src/api/deviceAuth.ts` and `deviceStorage.ts` hold the device key and proofs.
- `web/src/api/terminalSocket.ts` builds the WebSocket address and parses status frames.
- `web/src/hooks/useTerminalAccess.ts` says whether this browser may use terminals.
- `web/src/api/terminalSocket.ts`, `web/src/hooks/useTerminalSession.ts`, `web/src/hooks/useSessionHistory.ts` and `web/src/lib/conversation.ts` are the socket, the history and the conversation list. `web/src/hooks/useSessionChanges.ts` keeps the changed-files list fresh (see [Changes tab and Split](#changes-tab-and-split)).
- `web/src/components/terminals/` holds `ConversationView`, `ConversationEntry`, `ToolCard`, `ConnectionBar`, `SessionDock`, `MessageBox`, `ModePicker`, `PromptDock`, `SessionHeader`, `SessionDetailsSheet`, `SessionStrip`, `SessionSheet`, `StatusDot`, `TaskBar`, `TaskList`, `TasksSheet`, `TaskView`, `ViewTabs`, `ChangesView`, `PhoneSessionList`, `IconLegend`, `ModeIcon`, `NewSessionSheet`, and the shell pieces `SessionsRail`, `SessionStripRail`, `SessionsDrawer`, `TerminalsEmptyState`, `PickSession`, `AccessScreen` and `NewSessionProvider`.

## Who may see what

`useTerminalAccess()` returns one of four answers from `useMeta()` and the stored device id:

- `ready`: the PC's own browser (always, Remote mode or not), or another device that is paired while Remote mode is on.
- `needs-pairing`: another device, Remote mode on, nothing paired in this browser.
- `unavailable`: a browser the server does not treat as the PC while Remote mode is off. The layout shows the Remote-off screen (see [Device screens](#device-screens)); it no longer redirects.
- `loading`: not known yet. Nothing is rendered and nothing is requested.

`Nav` shows the Terminals link to the PC always and to another device only while Remote mode is on (`remoteOrLocal`). This is only UX: the server refuses terminal requests regardless, and a paired device's request also needs its credential.

## Shell by width

The routes keep their URLs but are nested: `/terminals` is one layout route (`TerminalsLayout`) with three children, the index, `devices` and `:id`. The static `devices` path wins over `:id`, so links from Live and Manage Sessions keep working. `TerminalsLayout` reads `useViewportClass()` once and picks the shell:

- **Wide (1024 px and up):** `SessionsRail` beside the outlet, so the rail stays mounted while sessions are switched.
- **Medium (640 to 1023 px):** `SessionStripRail`, a slim column with a menu button ("Show terminals list") and one status dot per session, beside the outlet. A dot of a running portal session opens it; an ended session or one running in a terminal is only shown and is resumed from the drawer. The menu button opens `SessionsDrawer`, the rail in a modal `<dialog>` from the left edge. It is kept mounted like `SessionSheet`, but the rail inside is mounted only while it is open. Esc, the scrim and a picked row close it.
- **Narrow (under 640 px):** unchanged. The heading and the two tabs stay, the index child is `TerminalsPage` (the phone list), and `:id` renders the full-screen session without them.

On wide and medium the tabs are gone: the rail's foot has a "Paired devices" link to `/terminals/devices`, and the "Terminals" heading sits at the top of the rail.

### The rail

`SessionsRail` and the strip read the same `useSessionEntries` (`useTerminals`, `useLive` and `buildSessionRows`), so the rail, the empty state and Pick a session cannot disagree and nothing new is polled. The rail lists the sessions in the phone's groups (`SESSION_GROUPS`: Needs you, Working, Idle and ended; an empty group is left out). A row shows the status dot, name, age, last line and the same tags as a phone card (`SessionTags`); an ended row reads "Ended, exit code 0" and a crashed one "Crashed" with the triangle, both with Resume. The open session's row carries `aria-current="page"`. A row that is not openable (ended, or running in a terminal) is not a link: when it can be resumed it has a Resume button that goes through `useResumeFlow`, disabled with its reason written under it, as on the phone card.

### New session dialog

`NewSessionProvider` owns the one "New session" dialog (`NewSessionSheet` around `useStartForm`, mounted only while open) and the start in flight. The rail, the empty state and the phone's toolbar open it through `useNewSession()`, which throws without the provider. The layout renders the provider above all three.

`NewSessionSheet` takes a `variant`. On a phone it is the "sheet": the shell of `SessionSheet`, a native modal `<dialog>` pinned to the bottom edge with a grab handle. On medium and wide screens it is the "dialog": the same `<dialog>`, centred over the scrim. Both hold the title "New session", the Project, Worktree and Ask before controls and Cancel beside Start. Cancel, Esc and the scrim close it and start nothing.

Start does not send the request from inside the dialog. `useStartForm` hands the request, the choices behind it (a `StartDraft`) and the project's name to the provider's `begin`, which closes the dialog and sends the request:

- **Pending.** While the request runs, the provider's `pending` value makes the rail, the strip's rail and the phone list show a "Starting…" row (`PendingStartRow`): the project's name, a spinning ring that stops under reduced motion, and Cancel. It is client state, so a reload loses it. Cancel stops waiting; if the host made the session anyway, the provider ends it when the answer arrives.
- **Success.** The row goes and the page opens the new session.
- **Failure.** The row goes and the dialog opens again with the same choices, one sentence saying why in a `role="alert"` paragraph, and the Start button reading "Try again". The sentence comes from the error's `reason` key (`ApiError.reason`, read from the JSON body), not from the message text: `folder_missing` reads "That folder no longer exists", `worktree_exists` reads "Couldn't make the worktree. That name is taken." and `limit` reads the limit sentence below. Any other failure shows the server's own message.

### Session limit

`useSessionLimit` (in `useSessionLimit.tsx`) reads `running` and `max_running` from the same `useTerminals` list the rail uses, so it adds no request. A list that has not loaded, or an older server that sends no counts, is never "at the limit". `LimitNote` shows under the New session button in the rail and on the phone list. Below the limit it reads "N of M sessions running on this PC". At the limit it reads "You have reached the limit of running sessions. End one to start another." and, on the PC only, adds a link "Change the limit in Settings" to `/settings#terminals` (only the PC can save the limit; see [Shell and theme](Shell-And-Theme.md)).

At the limit these controls are disabled, each with the limit sentence as its title or visible reason: New session (in the rail, the strip's rail and the empty state), Resume on a rail or phone row, Resume in the ended-session bar and the Resume button of the Live list and Manage Sessions. The server enforces the limit too, so a stale page still gets a 409.

### No session open

`TerminalsIndex` shows, by width:

- **Narrow:** the phone list.
- **Wide and medium, nothing listed:** `TerminalsEmptyState`, titled "No terminals yet", with a primary "New session" button and a link to Manage Sessions for resuming a past session.
- **Phone, nothing listed:** the same `TerminalsEmptyState` block, below the toolbar and the limit banner. The banner stays above the groups or the empty state and never hides them.
- **Wide and medium, sessions listed:** `PickSession`, titled "Pick a session". When one waits for the user it adds "Open <name>", which points at the first waiting session in the rail's order that has a page; a terminal Claude Code runs itself has none and is skipped.

Nothing renders until the list has loaded.

### Device screens

`AccessScreen.tsx` holds the two screens `TerminalsLayout` shows in place of the rail and every page except Devices, where the device pairs:

- `UnpairedScreen` (needs pairing): "This device isn't paired yet" and a "Pair this device" button to `/terminals/devices`.
- `RemoteOffScreen` (unavailable): "Remote access is off", a "Back to Live" button, and a quiet "Turn on in Settings" link to `/settings`.

The link exists because the PC's own browser is always `ready` (loopback with no forwarding headers), so it never reaches this screen. The only browser that can is one the server does not recognise as the PC, such as the PC opened through the gateway's address. The page cannot tell that apart from another device, so the screen words itself for another device and the link gives a PC user a way forward. The access rule is not changed; the server refuses terminal requests either way.

## Device proofs (`deviceAuth.ts`)

`createDeviceAuth(deps)` takes its storage, request function, `crypto.subtle`, clock and wait as dependencies so tests replace them. The exported `deviceAuth` is the instance the app uses.

- **The key.** `requestPairing(name)` makes a non-extractable ECDSA P-256 pair and stores it in IndexedDB (`deviceStorage.ts`). It posts only `kty`, `crv`, `x` and `y` of the public key, then works out the six-character short code itself from the SHA-256 of the raw public key, as the Security page describes.
- **Approval.** `waitForApproval(id, signal)` polls `GET /api/devices/pair-requests/{id}` every two seconds. `approved` stores the `device_id` beside the key. `rejected` and a 404 (expired after ten minutes) are reported as such.
- **The credential.** `terminalFetch(path, init)` is `apiFetch` plus the `x-ledger-device` header. It asks for a challenge, signs the nonce string's UTF-8 bytes (raw `r || s`, base64url, no padding) and posts the proof. The credential is held in memory only, shared by concurrent requests, and refreshed 60 seconds before it ends.
- **A 403.** A paired device proves again once and retries once before giving up.
- **A refused proof.** The stored pairing is cleared and `NotPairedError` is thrown. The pages invalidate the stored-device query, so the next render shows the pairing flow.
- **The PC.** With no stored device id the header is simply left off, so the PC's browser never pairs and never proves.

Every terminal and device query hook in `queries.ts` goes through `terminalFetch`, except the PC-only approve, reject and revoke, which use `apiFetch`.

## Session list

`useTerminals` polls `GET /api/terminals` every three seconds while the page is open. The list mixes sessions started here (`origin: "portal"`), sessions running in the user's own console and sessions that ended in the last ten minutes (both `origin: "terminal"`). The rows are typed as `TerminalRow` in `types.ts`, a union on `origin`: a terminal row has no viewers, starter or exit code.

The start form (`useStartForm`) starts new sessions only. It has three controls and a Start button:

- **Project** lists the projects the server offers as start targets, grouped by project folder.
- **Worktree** lists that project's own folder and its worktrees, then "+ new…". Choosing "+ new…" shows a Name field (60 characters) and a Type field (20 characters, `feat` by default). It is offered only when the project's own folder is a target, because the new worktree is created from it.
- **Ask before** (`ButtonSelector`) is the permission mode the session begins in: Ask each time (the default), Accept edits, Plan only, and on the PC only Auto-approve. The options come from `MODE_OPTIONS` in `ModePicker.tsx`, the same list the in-session picker uses. A pick of Auto-approve made while the page thought it was on the PC falls back to Ask each time if it no longer is.

Continuing the folder's latest session is no longer a start choice: resume a past session from its row, the Live list or Manage Sessions. The server still accepts `mode: "continue"` (see [API routes](../backend/API-Routes.md#post-apiterminals)), but the form sends `mode: "new"`.

Start is the form's primary action (`button-primary`). It sends `{target_id, mode: "new", permission_mode}`, plus `new_worktree: {name, type}` when "+ new…" is chosen, and is disabled until a worktree name is typed. In the New session dialog the request is sent by the provider and a failure reopens the dialog (see [New session dialog](#new-session-dialog)). Where the form sends the request itself (no `onStart`), a refusal shows the server's message after "Couldn't start", and a 409 `running_elsewhere` opens the transfer dialog. The server names the kept worktree path when a start fails after the worktree was created.

Each row shows the label, start time, and its status. A portal row adds who started it (this PC, the device's name from `useDevices`, or "a paired device") and its viewers, and an exited one shows the exit code, with the status word Crashed (a warning triangle) when `ended_by` is `crash`. A terminal row says "in a terminal". The buttons follow the row:

- **Open** appears only on a running portal row.
- **Resume** appears on every exited row and on every terminal row, and goes through `useResumeFlow` with the row's `session_id`. It is disabled with a reason when `folder_exists` is false or the id is not known yet. Resume is offered on phones only here, in the Terminals list: the Manage Sessions page is desktop only.
- **End** appears only on a running portal row and is confirmed with `ConfirmDialog`.

### Phone list and New session sheet

On a narrow screen (`useViewportClass() === "narrow"`) the page draws the phone layout. The layout shows this page on a phone only (a wider screen gets the rail, see [Shell by width](#shell-by-width)), so the page has no wide list or inline start form any more.

The list groups sessions into cards (`PhoneSessionList`) under "Needs you", "Working" and "Idle and ended" (idle and ended share the last group). A group with no sessions is left out. The cards render from the same `SessionRow` as the strip and the switch sheet (see [Session strip and switch sheet](#session-strip-and-switch-sheet)), so the page also runs `useLive` here, enabled once access is ready. A card shows a `StatusDot`, the name, the age of the last activity, one line of what the session is doing or last said (with a warning icon when it needs the user) and a row of tags. The card of any portal session, running, ended or crashed, is a link to its conversation (an ended one opens read-only with its Resume bar). A card that can be resumed shows a Resume button beside the link (a button cannot sit inside a link), going through `useResumeFlow` and disabled with its reason (folder gone, id unknown, limit) written under it. A terminal Claude Code runs itself has no page, so its card has Resume and no link. The phone card has no End button; End session is inside the session.

The tags come from one component, `SessionTags`, which the sessions rail rows use too, so the two cannot drift. Each tag is a `role="img"` with an accessible name, and is left out when its fact is unknown:

- **Model:** the readable model name (see `modelName.ts`), named "Model Opus 4.5". Left out while the model is unknown; there is no placeholder.
- **Tasks:** "1 task" or "N tasks", named "N background tasks". Shown only while the count of running or waiting tasks is above zero; an ended or crashed row has none.
- **Branch or worktree:** "Branch main", from the live item.
- **Lines added and removed:** `+4−1`, named "4 lines added, 1 removed". It is left out when the counts are unknown or both zero, so a card with no changes has no +/- tag.
- **Permission mode:** an icon named by the mode ("Ask each time", "Accept edits", "Plan only", "Auto-approve"), from `ModeIcon`. A terminal row has no mode and shows none.
- **Relayed prompts approved automatically:** a bolt with that name, shown when the live item's auto-approve switch is on. It is separate from the "Auto-approve" permission mode.
- **Runs on the PC:** a monitor named "Runs on the PC", shown on every session that has not ended.

The heading, the info button named "What the icons mean" and "New session" share one row above the tabs (`TerminalsLayout` owns the heading and the tabs; the list's buttons are placed beside the heading with CSS `order`). The info button carries `aria-expanded`. It opens `IconLegend`, which lists, in order: the five status shapes (filled dot waiting for you, spinning ring working or starting, empty ring idle, square ended, triangle crashed), branch or worktree, model, background tasks, cross (a task failed), tick (a task is done), lines added and removed, the four mode names, "Relayed prompts approved automatically" and "Runs on the PC", each beside its meaning. Both live in `web/src/components/terminals/`.

The "New session" button opens the start form in a bottom sheet (`NewSessionSheet`, variant "sheet"), with a grab handle and visible "Project", "Worktree" and "Ask before" labels. It is the same dialog medium and wide screens get, as described in [New session dialog](#new-session-dialog), including the "Starting…" row, the reopen after a failed start and the limit. A successful start opens the new session's conversation.

### Resume and the transfer dialog

`web/src/components/sessions/ResumeDialog.tsx` holds `useResumeFlow`, shared by this page and Manage Sessions (see [Frontend: sessions page](Sessions-Page.md#resume)). `resume` calls `POST /api/terminals/resume`, which the server answers in one of these ways:

- 200: the portal session record, which may be one already running. The page opens `/terminals/<id>`.
- 409 `running_elsewhere`: the transfer dialog opens for the returned `session_id`.
- 409 with another message: the limit, or an outdated host. The dialog shows "Session limit reached" with the server's message and links to Terminals and Settings.
- 422 "the session's folder no longer exists": the dialog shows "Cannot resume this session".

The transfer dialog is the shared `ConfirmDialog`, extended with `confirmTone`, `confirmDisabled`, `cancelLabel` and `actionsNote`. It names the session by its title and folder path (the `folder` the state route returns), and lists three numbered steps: let Claude finish or press `Esc`, exit Claude Code (`/exit`, or `Ctrl+C` twice), and come back. Once the session has ended, the first two steps show a check and the third reads "You are back. Resume the session below." Until then, the reason "Available once the session has ended in your terminal." sits beside the buttons and describes the disabled Resume in Ledger. It polls `GET /api/terminals/sessions/<id>/state` every two seconds through `useSessionRunState`, and "Check again" refetches at once. Resume in Ledger stays disabled until the state is `ended` and the folder exists and the limit has room, then calls the resume route and opens the session. A state of `in_portal` just opens that portal session. Cancel closes the dialog, which stops the polling, and starts nothing. The app never stops the other process. `ApiError.body` carries the 409's JSON, so `state` and `session_id` reach the page.

## Conversation view

The view shows one portal session as a conversation, not a terminal screen. Its pieces are:

- `useTerminalSession(id, ready, attempt, historyReady)` fetches a single-use ticket (`POST /api/terminals/{id}/ticket`), opens `ws(s)://<page host>/api/terminals/{id}/ws?ticket=` and turns the frames into connection state, the link to the PC (see [Connection states](#connection-states)), session status and live entries.
- `useSessionHistory(id, ready, reload)` fetches the saved conversation, newest 200 entries (`HISTORY_PAGE_SIZE`) first, and older pages on `loadEarlier` (`GET /api/terminals/{id}/history`). It loads the newest page again whenever `reload` changes.
- `web/src/lib/conversation.ts` turns both into one list: `entriesFromHistory` and `entriesFromEvent` make entries, `mergeEntries` puts history first and drops a live entry whose `uuid` history already holds, and `buildTimeline` pairs each tool call with its result, adds date breaks and opens a failed shell card.
- `ConversationView` is the scrolling log. It follows the newest entry until the user scrolls up, loads earlier entries at the top and keeps its place when they arrive. While only the newest page is loaded it shows the line "Showing the last 200 messages" above a "Load earlier" button (it reads "Loading earlier messages…" while a page is fetched). Once an earlier page has loaded, the line goes.
- `ConversationEntry` and `ToolCard` draw a message, Claude's reasoning, a tool card or a "Conversation cleared" marker. A tool card is collapsed unless it is a shell command that failed. Saved history carries `is_error` on a failed tool result, so a failed command is open there too, and `tool_use_id` on a call and its result, so results pair by id and "Show the last error" finds the card in a session opened from history. The card of the call that was running at a crash reads Failed, not Running.
- `SessionDock` holds the status word, a quiet End session button, the permission-mode picker, the message box and the slash-command chips. There is no Stop button and no `interrupt` frame: End session is the only way to stop Claude. The picker offers Ask each time, Accept edits and Plan only everywhere, and adds Auto-approve (`bypassPermissions`, shown as "Ask nothing" before it was renamed) on the PC only. It is a different thing from the header's Auto-approve switch (see [Prompts](#prompts)): the mode makes Claude Code stop asking at all, while the switch answers the prompts that are asked.

`MessageBox` shows a "Quick replies" row above the box, on every screen size, only while the session is Idle (`SessionDock` passes `showQuickReplies={state === "idle"}`). The chips are Continue, Summarize, Run the tests and "/ Commands". A text chip puts its text in the box and focuses it; it never sends, so the user taps Send. "/ Commands" puts "/" in the box, which opens the slash-command list. Every chip is disabled while the box is, for example when the session has ended. The chips wrap onto more lines instead of scrolling sideways.

The socket frames and what the view does with them:

- `status` sets the state, permission mode, command list, Claude session id, model and worktree name. The model is `null` until the session's first reply, and a status frame is sent for it only when it changes. The worktree name is fixed when the session starts and is `null` in the project's own folder. A terminals row carries the same two fields, so the header can show them before the socket connects.
- `tasks` carries the host's whole task list. `parseTerminalFrame` drops items with no id or an unknown state, and `useTerminalSession` replaces its `tasks` and `omitted` whole on each frame, so a replay cannot double a task. The log still hides the SDK task messages.
- `event` adds entries once per sequence number, because a reconnect replays the current turn.
- `error` shows the host's refusal in a `role="alert"` notice. When it carries the `id` of a send, that message is marked failed too (see [Message delivery](#message-delivery)).
- `sent` (`{id}`) is the host's acknowledgement that it handed that message to Claude; it marks the message sent.
- `exit` carries `code`, `ended_at`, `ended_by` (`user`, `crash` or `null`) and `crash_tool` (`{tool_use_id, name, summary}` or `null`). The dock then drops the mode picker and message box and shows the Resume bar (below), and the page shows the ended or crashed screen. The `status` frame carries `ended_by` and `crash_tool` too, so a viewer that joins late gets them. `closed` shows "Disconnected: <the server's reason>" with a Reconnect button, which raises `attempt` and so starts over with a fresh ticket, a cleared screen and a history reload. A bare drop from a host that has sent no heartbeat says "The connection was lost." in the same notice.
- `heartbeat` carries nothing. The host sends it to an idle viewer (see [Backend: live sessions and prompts](../backend/Live-Sessions-And-Prompts.md)). Any frame, a heartbeat included, proves the link is alive, and the first heartbeat switches the link tracking on.
- `cleared` (after `/clear`) adds a "Conversation cleared" marker and switches the Claude session id, so prompts and the auto-approve switch follow the new session.

### Connection states

The hook judges the link to the PC from the time since the last frame, and `ConnectionBar` (between the header and the conversation) shows it. This is separate from the server's own banner: the `closed` frame and its Reconnect notice (above) mean the host or the server ended the connection on purpose, while these states mean the frames simply stopped arriving. The conversation and message box stay on screen in every state.

No state is shown until the first heartbeat has been seen (`sawHeartbeat`), so `link` stays `live` before that. A host without heartbeats cannot be told apart from a quiet one, so it keeps the old behaviour: a bare drop shows "Disconnected" with Reconnect and nothing retries by itself. The thresholds are constants in `useTerminalSession.ts`:

- **Live** (under `RECONNECTING_AFTER_MS`, 5 s of silence): the bar shows nothing.
- **Reconnecting** (5 s or more): "Reconnecting…" with a working dot, and "Claude keeps working on the PC meanwhile."
- **Can't reach this PC** (`UNREACHABLE_AFTER_MS`, 60 s or more): a warning panel with a Retry button, "It may be asleep or turned off.", and the header's status word reads "Offline · Last seen HH:MM" (the time of the last frame).
- **Caught up** (`CAUGHT_UP_SHOW_MS`, 3 s): "Reconnected. Caught up." after the link came back.

The hook retries by itself. A bare socket close retries at once, and a down link (silence of 5 s or more, or a ticket request that failed for any reason except a refusal) retries every `RETRY_EVERY_MS` (15 s); a socket that closes straight after an attempt waits for that gap too. Retrying fetches a new ticket and opens a new socket while the entries on screen stay, so nothing flashes; the host replays its status and current turn, and entries are added once by key. A ticket refused with 401, 403 or 404, or a `closed` or `exit` frame is not retried. History reloads on a recovery keep any earlier pages already loaded with Load earlier. Retry (`retryNow`) tries again at once, and also restarts after one of those stops. Opening a different session or raising `attempt` (the Reconnect button) is not a recovery: it clears the screen and starts over.

History reloads when a recovery socket's first frame arrives (`reconnects` rises, and the page passes `attempt + reconnects` as `useSessionHistory`'s `reload`), so what was written while the viewer was away appears. "Caught up" shows only once the recovered socket's first status frame is in and the newest history page has loaded (`historyReady`, from `firstPageLoaded`).

The link bar and the offline status word are not shown once the connection is `exited` or `closed`, because those need no reconnect. The link is only tracked for `connecting` and `open`.

### Changes tab and Split

`ViewTabs` (`SessionView` is `"chat" | "split" | "changes"`) sits under the header: Chat, Split and Changes, where Changes carries a badge with the number of changed files. Split is offered on a wide screen only. The view is state of `TerminalViewPage`, kept per session. It starts as Split on a wide screen and Chat elsewhere. Split below wide shows Chat, and picking a tab leaves any open task view. The Chat pane stays mounted but hidden while only Changes shows, so the socket and a typed draft survive. When Claude has a prompt waiting and Chat is hidden, the page shows the notice "Claude is waiting for you in Chat."

`ChangesView` lists the session's changed files from `useTerminalChanges` (`GET /api/terminals/{id}/changes`, see [API routes](../backend/API-Routes.md#terminals-portal-sessions)). Its summary reads "N files changed, +A -D". Each file is a `ChangedFile` entry, open by default, with its open state keyed by path. The diff comes from `useTerminalFileDiff` and is requested only while the entry is open. The states are:

- Loading, and an error with a "Try again" button.
- "Files unavailable", worded by the reason the server gives.
- "No changes yet" when the list is empty.
- A binary file or one too large to show gets a line saying so instead of a diff.

Each entry has an "Ask Claude" button. It sends a fill request (`fillRequest {id, text}`) through `SessionDock` to `MessageBox`: the text replaces an empty draft, else goes on a new line after it, and the cursor is focused at the end. It never sends. A `focusPath` and `focusCount` pair from the page scrolls the view to a file and refreshes the list.

`useSessionChanges` refreshes the list when an Edit, MultiEdit or Write result finishes, when the session goes from busy to idle, and when the view is shown. While the view is shown and the session has not ended it also polls every `CHANGES_POLL_MS` (10 s).

In the conversation, `editDiff(name, inputJson)` in `conversation.ts` turns an edit tool's input into `+` and `-` lines that `ToolCard` shows in the card, cut at 200 lines. The card's "Review in Changes" button calls `onReview` and opens that file in the Changes view.

### Task bar

`TaskBar` (`web/src/components/terminals/TaskBar.tsx`) sits above `ConversationView` in `TerminalViewPage` and renders nothing while there are no tasks. The bar reads "N background tasks" ("1 background task"), then the non-zero counts joined by dots in the order failed, running, waiting, done, for example "1 failed · 1 running · 1 done" (`summarizeTasks` in `web/src/lib/taskSummary.ts`). Once the session has ended, a task that was running or waiting counts as "unfinished" in place of those two.

The bar is a button (`aria-expanded` on the list, `aria-haspopup="dialog"` on a phone). On a wide or medium screen it opens `TaskList` under the bar; on a phone it opens `TasksSheet`, the bottom sheet "Tasks in this session" (a modal `<dialog>` built like `SessionSheet`). The first row is Main, then one row per task in start order: a mark, the name, the start time, the state word and the description. A failed task has a cross and the word Failed, a done task a tick, and an unfinished one the word Unfinished, so no state is colour alone. When the host left tasks out, a last line reads "N more tasks are running and not listed". Picking a task opens it; picking Main closes the task view.

### Task view and End task

Which task is open is state of `TerminalViewPage`, not a route, so the socket and the message box stay mounted and a typed draft is kept (the box is hidden, not unmounted). `TaskView` replaces the conversation with a line "Viewing <name>, a background task", a Back to main button, the task's state word and its output as plain text in a `<pre>`. A failed task also shows its `summary` as the reason. The summary is the task's own final notification text, because no SDK message carries an exit code, so "Failed" shows an exit code only when the summary text holds one.

`useTaskOutput(sessionId, taskId, running)` reads `GET /api/terminals/{id}/tasks/{task_id}/output` (see [API routes](../backend/API-Routes.md#get-apiterminalsidtasks-taskid-output)). It fetches once, and again every `TASK_OUTPUT_POLL_MS` (3 s) only while the task is running or waiting. A 404 reads "Output is no longer available", a failure "Couldn't load the output.", an empty text "No output yet", and a cut read adds "Earlier output is not shown.". What the output holds depends on the host: finished shell tasks usually come from the file, running ones from progress lines (the file path arrives only on the final notification). Whether the file survives the session's end is unconfirmed, so the 404 message is expected.

**End task** is in the dock's status line while a running or waiting task is open in a live session, and nowhere else. Pressing it sends `{type: "end_task", task_id}` (`endTask` in `useTerminalSession`). The button reads "Ending..." until the task list shows the task ended, which happens on the SDK's `killed` or `stopped` word, never on the press. An `error` frame, or `END_TASK_TIMEOUT_MS` (10 s) with no change, resets the button and shows "Couldn't end the task". After the session ends the button is gone and unfinished tasks read "Unfinished". Where the message box was, the dock reads "Tasks report back to the main conversation. Go back to main to message Claude."

The view sends `send` and `set_mode` frames. The user's own message is added to the log when sent, because the host does not echo it.

### Message delivery

Every message the user sends gets an id (`m<counter>-<random>`) in its `send` frame, and the entry in the log carries a delivery state from `useTerminalSession`: `pending` (sent, not yet acknowledged), `sent` (the host's `sent` frame arrived) or `failed`. A pending message looks like any other. Nothing extra shows once it is sent.

A message becomes failed when the socket closes or reconnects before its acknowledgement, when `ACK_WAIT_MS` (10 s) passes with none, or when an `error` frame names its id. A `sent` frame that arrives late still turns a failed message back to sent, so a slow link does not leave a wrong warning.

`ConversationEntry` draws a failed message with a "Not sent. The connection dropped." block (just "Not sent." followed by the host's reason when the host refused the message), a Try again button and a Copy text button. Try again (`retry(messageId)`) sends the same text under the same id, and shows only while the connection is open. Because the host remembers the last 50 accepted ids and acknowledges a repeat without sending it to Claude again, a retry of a message that had in fact arrived does not duplicate it. Copy text puts the text on the clipboard; where the clipboard is unavailable it shows the text in a read-only field that is already selected, so it can be copied by hand.

`web/src/lib/conversation.ts` drops a delivered local copy once the saved history holds the same user message, so a reload does not show it twice.

## Prompts

Prompts do not travel on the socket. `PromptDock` (`web/src/components/terminals/PromptDock.tsx`) reads the session's oldest pending prompt with `usePendingDecision` (`GET /api/sessions/{claude_session_id}/pending-decision`, polled) and answers with `useAnswerDecision` (`POST .../decisions/{prompt_id}/answer`), the same hooks the Live list uses, so whichever surface answers first wins. It is shown while the session is usable and its Claude id is known.

- **Permission card.** A title ("Claude wants to run a command" for Bash and PowerShell, "Claude wants to use <tool>" otherwise), then the tool's description under a Description label and its command under a Command label. Other tools show their input as JSON under an Input label. Deny and Allow sit side by side, and "Always allow" (`allow` with `always: true`) is a link-style button under them. The dock never shrinks below the card: the conversation above gives way, and a very long prompt scrolls inside the dock.
- **Offline.** While the link to the PC is down the page passes `offline` to `PromptDock`. The card stays on screen, raised with a warning border, but its controls are disabled and the note "Reconnect to answer" shows, so an answer is never sent into a dead link and the card does not vanish.
- **Question card.** `DecisionPrompt` from the Live list, which sends `answer` with the question text mapped to the chosen label.
- **Plan card.** `ExitPlanMode` shows `tool_input.plan` with Approve and "Keep planning". Keep planning sends `deny` with the optional note as `reason`.
- **Settled.** When a prompt disappears, the dock shows one line such as "Bash: Allowed". For an answer given here it names that answer. For a prompt settled elsewhere (the Live list, another device, auto-approve) it shows "Allowed", or "Answered" for a question, because the pending-decision route does not say which way it went. A 409 shows that the prompt was already answered.

## Phone layout

On a narrow screen `AppShell` hides the bottom tab bar while `/terminals/:id` is open (not `/terminals/devices`) and sets `data-in-session` so the page gives the bar's height back. The header's link becomes a 44 px chevron icon button named "Back to Terminals". The view stays above the on-screen keyboard: `index.html` sets `interactive-widget=resizes-content` for Android Chrome, and `useKeyboardInset` measures `visualViewport` for Safari and the view subtracts it (`--keyboard-inset`).

The header (on a phone, a row under it, so the switch cannot squeeze the title) also carries the session's **Auto-approve** switch (`AutoApproveControl`, see [Frontend: sessions page](Sessions-Page.md#auto-approve)). The Claude session id comes from the socket (so it follows `/clear`), else the terminals row's `session_id`, and is matched against `useLive({ auto: true, enabled: ready })`. When the id is null or that session is not in the live list, such as after it exited, nothing is rendered. The control also stays hidden until a prompt has been relayed. The switch is editable for any browser that may use terminals, so the PC opened through its network address needs to be paired first, as for terminals themselves.

### Session strip and switch sheet

`SessionHeader` draws the header. The session's model id comes from the socket's status frame, else the terminals row, and `web/src/lib/modelName.ts` turns it into a readable name (`claude-opus-4-5` becomes "Opus 4.5", a trailing date is dropped, an id it does not recognise is shown as sent). The worktree name comes the same way; `null` reads "Project folder".

On a narrow screen the header shows the back arrow, the session name over a second line `worktree · model` (the model is left out until known), an info button named "Session details: folder, worktree, model" and the switch button. The second line wraps instead of being cut. The switch button is named "Switch terminal, N waiting for you", or "Switch terminal" when none wait, and carries a badge with N. N counts the other sessions that wait, because the user is already looking at this one.

The info button opens `SessionDetailsSheet`, a bottom sheet titled "Session details": a modal `<dialog>` kept mounted like `SessionSheet`. It lists Folder, Worktree, Branch, Model, Ask before (the permission mode's label) and Running ("On the PC, started HH:MM"). A value that is unknown is left out, except Worktree and Running. Esc and the backdrop close it and focus returns to the info button.

### End session, Resume bar and ended screens

**End session** is the dock's only stop control. It is shown while the session runs and opens a `ConfirmDialog` (a bottom sheet on a phone, through its `sheet` prop); confirming calls `DELETE /api/terminals/{id}`, which interrupts Claude, disconnects it and stops its process tree if it will not exit. Once the session has exited, `SessionDock` replaces the mode picker and message box with `ResumeBar`: "This session has ended.", a Resume button (through `useResumeFlow`, disabled until the Claude session id is known) and, on wide screens, a link to Manage Sessions.

`SessionEnded` sits under the conversation. After a user's End session it reads "You ended it at HH:MM.", after a clean exit "Ended at HH:MM.", each with "The conversation is read-only.". After a crash it shows a warning triangle, "This session crashed", the exit code and the `crash_tool` summary, and a "Show the last error" link that scrolls to and opens that tool's card. The header's state chip reads Ended or Crashed (never Exited), and the dock's status word carries its `StatusDot` at every width. The host never writes the crash summary to its log.

**Missing folder.** When the status frame says `folder_missing`, the session is read-only and `MissingFolderPanel` replaces the message box and the Resume bar (also after an exit). The panel has an amber border, a folder icon, the heading "The folder this session worked in was removed" and one button, "Start fresh in the project folder", which calls `POST /api/terminals/{id}/start-fresh` and opens the new session. At the session limit the button is disabled and the shared limit sentence shows; a 409 `limit` answer shows the same sentence and the button stays enabled. A 422 `folder_missing` answer (the project folder is gone too) replaces the button with a warning icon, "That folder no longer exists" and "It may have been moved or deleted. Pick another project, or try again.". The header shows an amber "Worktree missing" chip (a "Folder missing" chip for a session in the project folder) with a warning triangle, kept on one line; on a phone it leads the second line. Background tasks that were running show "Unfinished" with no End task, failed tasks keep their output, and the Changes tab reads "Files unavailable". The conversation stays readable and End session still works.

The wide header shows the name, a line `branch · Running on the PC · started HH:MM`, a "Model" chip, a "Worktree" chip and the folder path, then the connection state and the controls.

Under the narrow header a strip labelled "Your terminals" (`SessionStrip`) is shown when more than one session is listed. It holds two chips, each with a status dot and the name. The open session's chip is always among them and carries `aria-current="page"`; the other slot goes to the first session in the order needs you, working, idle, ended. The rest hide behind a "…" chip named "N more terminals. Open the terminals list", which links to `/terminals`. The strip never scrolls sideways, and a long name is cut with an ellipsis.

The switch button opens the "Your terminals" sheet (`SessionSheet`): a modal `<dialog>` pinned to the bottom edge, kept mounted and synced to `open` by `showModal()` and `close()` as `ConfirmDialog` is. The sheet starts with a grab handle. Each row shows the status dot, the name, the last activity with its age (the activity wraps rather than being cut), and the status word "Waiting for you", "Working", "Idle" or "Ended". A session with no live data has no last message, so its row shows only the time it started or ended. Picking a row opens that session and closes the sheet, "All terminals and new session" links to `/terminals`, and Esc, the scrim and both links close it.

`StatusDot` draws the status as a shape as well as a colour: a filled dot (needs you), a spinning open ring (working), an empty ring (idle), a square (ended) and a warning triangle (crashed).

The strip, the sheet and the phone list all render from one derived row, `SessionRow`, built by `buildSessionRows` in `web/src/lib/terminalRows.ts`. It joins each terminals row to its live item (by Claude session id, else by portal id) and gives `{ id, name, status, activity, activityAt, age, branch, mode, onPc, autoApprove, changes, model, taskCount }`. Status is `needs-you` for a pending decision or a live item whose typed status is `needs-you`, `working` for a live item that is `working` or `working-in-background`, `ended` for an exited row, `crashed` for an exited row whose `ended_by` is `crash`, and `idle` for any other live item (`your-turn`, `handed-over`, `unknown`). An exited row's last line reads "You ended it" when `ended_by` is `user`, else "Ended, exit code N" or "Crashed, exit code N". The live item's typed status comes from the API (see [Live sessions and prompts](../backend/Live-Sessions-And-Prompts.md#session-status)). The five status words are Waiting for you, Working, Idle, Ended and Crashed, and a crashed row sorts into the "Idle and ended" group. `model` is the terminals row's model (null when unknown) and `taskCount` its running and waiting tasks (0 for an ended or crashed row). The page reuses the two polls it already runs, `useTerminals` and `useLive`, so the surfaces cannot disagree and nothing new is polled. `countWaiting` counts the rows that need the user.

## Devices tab

On the PC the tab lists pending requests with their short codes (Approve is the primary button; Reject is a plain one, not red, since a rejected device can just ask again) and the paired devices (Revoke, confirmed). On a paired device it lists the devices without those controls and offers "Remove this device" on its own row, confirmed. A device with nothing paired sees `PairingFlow`: a name field with a primary Request pairing button, then the short code while it waits.

The short code shows under a visible "Pairing code" caption, large and bold, both on the PC's request rows and on the waiting device. The device name field has a visible "Device name" label. Each Revoke button is named "Revoke" plus the device's name for screen readers, while its visible text stays "Revoke".

## Live list link

`LiveControl` shows an "Open terminal" link to `/terminals/<id>` when the live item has `terminal_id`. When it has none, it shows a Resume button instead. The button goes through `useResumeFlow`, so the server's 409 `running_elsewhere` opens the transfer dialog (see [Resume and the transfer dialog](#resume-and-the-transfer-dialog)), and success opens the new terminal.

## Tests

- `deviceAuth.test.ts`: key, short code, polling, proofs, refresh, retry, refused proof. Uses a fake `crypto.subtle`, storage and request function.
- `TerminalsLayout.test.tsx`, `SessionsRail.test.tsx`, `TerminalsEmptyState.test.tsx` and `PickSession.test.tsx`: the shell by width, the rail's groups and Resume rows, the empty state, Pick a session and the access screens.
- `TerminalsPage.test.tsx`: list, the start form (the Ask before choice and the request body, new-worktree fields, git messages; run on a phone, where the form is in the New session sheet), `NewSessionProvider.test.tsx` (the "Starting…" row, Cancel, the reopen with Try again and each failure reason) and `useStartForm.test.tsx`, `SessionTags.test.tsx` (model and task tags, singular and plural, none when unknown), the phone cards (groups, dot shapes, tags and their names, no +/- tag without changes, Resume, ended cards that open), the icon legend's entries in order and its toggle, the "No terminals yet" block, the limit banner above the groups, and the sheet's Cancel, terminal and ended rows, Resume and the transfer dialog (a mocked running-then-ended state sequence, Check again, Cancel, folder gone, limit), end, access states.
- `TerminalViewPage.test.tsx`: fake WebSocket. Connection states, history paging, live replies and dedupe, tool cards, the message box, End session and its confirmation, the ended and crashed screens with the Resume bar, the mode picker, the back arrow on a phone, the `/clear` marker and session id, and the header's auto-approve switch.
- `useTerminalSession.test.ts` and `ConnectionBar.test.tsx`: the link states and their timings, the retry rule, the heartbeat guard, the history reload on a recovered socket, "Caught up", and the bar's three forms.
- `SessionStrip.test.tsx` and `SessionSheet.test.tsx`: the two chips (the open session always included), switching and the "…" chip, shape per status, the sheet's rows, row pick, list link, Esc and scrim, and the fallback time. `SessionHeader.test.tsx` and `SessionDetailsSheet.test.tsx` cover the header forms and the details sheet; the header-from-row-then-socket case is in `TerminalViewPage.test.tsx`.
- `PromptDock.test.tsx`: each permission, plan and question control posts the right answer, a 409 notice, and a prompt answered elsewhere shown as allowed.
- `AppShell.test.tsx`: the tab bar is hidden on a phone inside a conversation only.
- `ViewTabs`, `ChangesView`, `ToolCard`, `MessageBox`, `useSessionChanges` and `editDiff` have their own tests: the tabs by width, the changes states and the fill request.
- `conversation.test.ts`: pairing, date breaks, a failed command open from live events and from saved `is_error`, and the cleared marker.
- `DevicesPage.test.tsx`: the PC view, the paired-device view, pairing, and the accessible names (Revoke buttons, "Pairing code" figure, "Device name" label).
- `Nav.test.tsx` and `LiveControl.test.tsx`: the nav entry, the open-terminal button and the Resume button.

The IndexedDB code in `deviceStorage.ts` has no test, because jsdom has no IndexedDB. The tests replace it with an in-memory fake.
