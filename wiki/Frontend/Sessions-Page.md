# Frontend: sessions page

This page explains how the Live and All sessions pages are built, including the session detail dialog, delete and the tokens chart. Read it before changing them. A live session and Remote mode are defined in the [Glossary](../Glossary.md#live-session).

> Requirements live in `openspec/specs/web-dashboard/spec.md`, `openspec/specs/remote-session-control/spec.md`. This page describes how the code meets them, not what it must do.

## Pages

Live and All are separate pages. Each keeps its selection in the URL (`?session=<id>`), so a reload or a shared link reopens the selection.

- `web/src/components/sessions/` holds the shared code.
- `web/src/pages/LiveSessionsPage.tsx` is Live, at `/`.
- `web/src/pages/SessionsPage.tsx` is All, at `/sessions`.

The All page is desktop only. Its `/sessions` route in `web/src/App.tsx` is wrapped in `web/src/components/DesktopOnly.tsx`, which under 640px (the `narrow` class from `useViewportClass`) shows "Sessions is desktop only", "Reopen this page on a desktop to view it." and a "Back to Live sessions" link to `/` instead of the page. The page is not mounted there, so it requests no data, and it returns (with its filters reset) when the window widens. Live (`/`) is unaffected.

## Live

### The list

`LiveList` polls through `useLive`. It has its own "Auto-refresh" switch. The page titles match the navigation labels: "Sessions" for the Live list and "Manage Sessions" for the All list. The "Last refreshed" time is shown only in the top bar. Compact and pending chips use at least 0.78rem text.

Each row can carry two badges. `LiveList` badges a row (`pending-badge`) from `/api/live`'s `pending_decision`. It shows a **Should compact** (amber) or **Needs compact** (red) pill (`compact-badge`) from the row's `compact.state`, muted while the session is `idle`.

A session whose `kind` is `bg` (a background session with no window) also gets a neutral **bg** pill (`compact-badge bg-badge`) beside its project name, with the hover title "Background session, no window". It sits in the Project column, so it shows on table rows and on cards, where the Kind column is hidden. Interactive and unknown kinds show no pill.

The Live list shows one row per session. `/api/live` sends one item per session, with a `pids` array holding every process id that runs it (the main one first). The page rows are keyed by session id, so a repeated id would leave stale duplicate rows behind when the list re-sorts. `useLive` therefore also keeps only the first item per session id, through a `select` function (`dedupeLiveSessions` in `web/src/api/queries.ts`).

The PID column shows every id in `pids`, joined with ", ", for example "4100, 5200" when two processes run one session. It falls back to the single `pid` when `pids` is missing, as from an older backend.

The Live list (not All) also gains an **Auto-approve** column that marks sessions with it on. The column appears only once `/api/meta.relay_hook_seen` is true, and on narrow cards it is a badge instead.

### The panel under the list

Selecting a row renders `LiveSessionPanel` under the list, not in a dialog. The panel holds `LiveControl`, a control-only view. The panel reads the Live list from the query cache with `auto: false`, so only `LiveList`'s switch drives polling.

### The pending prompt

`LiveControl` shows the session's oldest pending prompt, drawn by `DecisionPrompt`. A permission prompt offers Approve and Deny with an optional reason. Approve (and Send answer for a question) is the prompt's one primary action (`button-primary`, kept while it reads "Sending…"), and Deny stays the quiet red `button-danger`. An `AskUserQuestion` offers the real options, multi-select and free text. The prompt logic is in `web/src/lib/prompt.ts`.

`usePendingDecision` polls while it is mounted. If a prompt vanishes without this view having answered it, the view says the session already moved on instead of going blank, and a 409 says the same. It shows nothing on a non-local device while Remote mode is off.

`LiveControl` also has an "Open repo window" button (`useOpenRepo`) and a "Last auto-approved: tool at time" line. When the live item has `terminal_id`, a portal terminal runs the session and an "Open terminal" link to `/terminals/<id>` appears (see [Frontend: terminals pages](Terminals-Page.md)).

### Auto-approve

`AutoApproveControl` sits beside the panel's title and is a per-session **Auto-approve** switch (`useSetAutoApprove`). It is a switch wherever `useTerminalAccess()` is `ready`: the machine running the app, or a paired device while Remote mode is on. `useSetAutoApprove` sends through `deviceAuth.terminalFetch`, so a paired device's request carries its credential and the PC's carries none. Anywhere else it is read-only "Auto-approve on" text, and a refusal from the server (for example Remote mode not ready) shows its message. When a paired device switched it on, the live row's `auto_approve_by` holds that device's name and both the caption and the switch label add it, as in "Auto-approve on (Pixel 8)". It is shown nowhere until `/api/meta.relay_hook_seen` is true. The terminal view shows the same control in its header (see [Frontend: terminals pages](Terminals-Page.md#terminal-view)).

### Remote mode control

`LiveList` carries `RemoteModeControl`. On the machine running the app (`is_local`) it is a switch. Elsewhere it is read-only text such as "Remote mode: on, 7h left".

The switch drives the whole of Remote mode through `POST /api/remote-mode`. It shows the starting step ("Starting Docker…") or the failure reason from `/api/meta.remote_mode`, and it stays checked while starting so it can cancel.

Once Remote mode is `ready`, a **Show QR** button opens `RemoteQrDialog`. The dialog uses `useRemoteQr`, which fetches `/api/remote-mode/qr` only while it is open. It shows the code and the address, never the token. When the response's `addresses` lists more than one entry (Tailscale and LAN), a `ButtonSelector` above the code switches between them, with Tailscale selected first; the image and the address under it follow the choice. With one entry there is no control. The choice lives in the dialog body's state, so it resets to Tailscale each time the dialog opens.

## All

`AllList` debounces its search box (`useDebouncedValue`, 300ms). It drives `Project`, `Version`, `Branch` and `Worktree` `FilterMultiselect`s from the API's option lists. A `FilterMultiselect` is a `<details>`-based checkbox list, so no popover or portal machinery is needed. The list pages 50 at a time through `useTranscripts`'s "Load more".

Its columns are Project, Title, Updated, Messages, Cost, Context, Model, Branch, Worktree, Status and Actions. Every column except Status and Actions is sortable. Session ID, Started and CLI version are not columns: they moved to the session card, which frees width for Title, the widest column, wrapping to two lines. Status holds the Live and In Terminals badges. Actions holds Resume when terminal access is ready (see Resume below). The Version filter stays in the filter bar until the open question on it is decided.

In the table, the row's select button sits in the Title cell (`AllList` passes `selectColumn="title"`), so the Project cell holds no button. Under the list, a "* Estimated cost." note explains the asterisk on a cost figure. It shows when a listed session's cost is an estimate, and also when an open session has subagents, because a subagent's cost is always an estimate.

### Helpers in the list

The list contains only top-level sessions and orphans (a child whose parent is in neither store). A child session has no top-level row and shows only beneath its parent. Rows carry `parent_session_id`, `subagent_count` and `child_count`, so the expand control needs no extra request.

A session with either count above zero gets an expand toggle (`ExpandToggle`) in its Title cell, with a caption such as "3 subagents · 1 child session". The toggle is a sibling of the select button, so using it never opens the card. `ListTable` supports this through three optional props, `rowLeading`, `rowCaption` and `renderSubRows`, which only the All list passes. Narrow cards ignore them: below 640px the All page is not shown at all (see [Pages](#pages)).

Expanded, `HelperRows` (`SessionHelperRows.tsx`) adds rows to the same table, so each figure lines up under its column. Cost goes under Cost, model under Model, and "Started HH:MM:SS" under Updated. A subagent's cost is marked as an estimate. A session's own row always shows its own cost.

- Subagents come first, from the tree in `useSessionHelpers`. A nested subagent always shows beneath the one that started it, with no toggle.
- Child sessions follow. A child that has helpers has its own toggle, and expanding it fetches that child's helpers.
- A "Total with children" row closes the session, only when it has child sessions. It adds the child sessions' costs at every depth (`useChildSessionsCost`) and never adds subagents again, because the session's cost already includes them.

The open ids are one `Set` in `AllList`, shared by top-level rows and children. `useSessionHelpers` reads `GET /api/sessions/{id}/helpers`, which reads SQLite only, so expanding never re-parses a transcript. The query keys start with `session-helpers`, and a refresh or a delete invalidates them.

### Resume

When `useTerminalAccess()` is `ready`, `AllList` adds an **Actions** column (`actionsColumn`). Each row shows one of three things, chosen from data the page already holds, so no row asks the server on load:

- An open arrow (a link to `/terminals/<id>`) when a Live item has `terminal_id` for the session, meaning the portal runs it. The Live cell of that row also shows an "In Terminals" badge.
- A disabled Resume icon with the note "Folder is gone" stacked under it, so the note wraps inside the column, when the Terminals list (`useTerminals`) reports the session's `folder_exists` as false, or when a Resume was refused because the folder is missing.
- Otherwise the Resume icon, which goes through `useResumeFlow` and the transfer dialog described in [Frontend: terminals pages](Terminals-Page.md#resume-and-the-transfer-dialog).

Under the list, a note explains the icons: "The play icon resumes a session in Terminals; the arrow opens one already there."

The page is desktop only, so Resume on a phone is offered only in the Terminals list. A session that ended resumes at once and opens its conversation. One that still runs in the user's own terminal opens the dialog that guides the user out of it.

## Session detail

A row opens `SessionDialog`, a native `<dialog>`. It opens with `showModal()`, so Esc, focus-trapping and an inert background come for free. CSS turns it into a full-screen sheet under 640px. It stays mounted across selections, so a poll updates it in place without losing scroll position.

The dialog is the session card. It shows these, top to bottom:

- The session ID under the title. The list has no Session ID column.
- The recap block. It leaves out the session title, because the dialog heading already shows it. On a child session it starts with a "Started by" link that opens the parent's card (`onOpenSession`, which `SessionsPage` wires to the `?session=` URL). Then come First prompt and Last message from Claude, each cut to three lines with an ellipsis by the `clamp3` class and the full text in the `title` tooltip.
- The stats, in three groups: When (Started, Last updated), Size (Messages, Tokens per message, CLI version from the recap's `version`) and Cost. When the session has child sessions, the Cost headline is "Total with children" (`total_with_children` from the detail response), with "This session's cost" beneath it. Otherwise the headline is the session's own cost. A line under the stats says what the figures include.
- The `Detail` section.
- `Helpers`, folded by default, so a session with many subagents keeps a short card. It lists the subagents (nested ones indented) and the child sessions with their model, start time and cost. A child session there opens its own card. It is built from the detail response, not from `useSessionHelpers`.
- `DeleteControls`, described under [Delete](#delete).

The cost tooltip (`estimatedCostTooltip` in `web/src/lib/format.ts`) says an estimate covers the session's main thread and its subagents, and only models this app recognizes.

`Detail` holds these:

- The current-context figure.
- `TokensChart`, described under [Chart](#chart).
- The pinned `ContextBreakdownPanel`.
- The "All responses" table.
- The "what filled the context" tables, by tool and largest increases.

## Delete

`DeleteControls` confirm or cancel, then call `useDeleteSession`. They are disabled with a note when the session is live. A 409 during the confirm step surfaces the server's message. They are hidden entirely when `useMeta().is_local` is false.

## Chart

### Loading and drawing

`TokensChart` lazily `import()`s `vega-embed`. That way the Sessions page, the first thing a phone opens, does not pay for the bundle until a detail view needs it. The chart rebuilds and re-embeds its spec whenever the turns or the theme change.

The spec draws stacked Cache read, Cache written and New bars. It marks cache misses with ▼ and draws compaction as dashed rules.

### Hover and click

This applies when the chart has a `breakdown`. Hovering a bar shows a compact category tooltip. The tooltip is a vega-tooltip `formatTooltip` that escapes every transcript-derived string. A click or tap reports the response number.

An invisible hit-zone layer under the bars gives every response a full-height strip one step wide, so hover and click work even when hundreds of bars are a pixel wide. The selected bar stays solid and the others dim. A Vega signal drives that, so selecting never re-embeds.

The tooltip element is moved into the enclosing `<dialog>`, because a modal sits in the browser's top layer above anything left in `<body>`.

### The breakdown panel

`Detail` then pins `ContextBreakdownPanel` under the chart. It lists every category with its tokens and its share of that response's own context, never of a model window. Startup categories are marked `~` as estimates.

Categories expand to items. The panel is collapsed by default and dismissable, and it is replaced when another bar is picked. `web/src/lib/contextBreakdown.ts` holds the share, row and tooltip logic.

The table never scrolls sideways: it uses a fixed layout, so a long value (a Session ID, a title) is cut with an ellipsis and its full text is in the tooltip. Column widths come from each column's `weight` (see [Frontend: shared components](Shared-Components.md)).
