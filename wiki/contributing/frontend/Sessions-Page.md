# Frontend: sessions page

This page explains how the Live and All sessions pages are built, including the session detail dialog, delete and the tokens chart. Read it before changing them. A live session and Remote mode are defined in the [Glossary](../../Glossary.md#live-session).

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

Each row can carry two badges. `LiveList` badges a row (`pending-badge`) from `/api/live`'s `pending_decision`. It shows a **Should compact** (amber) or **Needs compact** (red) pill (`compact-badge`) from the row's `compact.state`, muted while the session is `your-turn` or `handed-over`.

The Status column draws `StatusBadge` from the API's typed `status`: an icon and `status_label` (never the raw registry word), blue for the working statuses, amber for `needs-you`, green for `your-turn`, muted for `handed-over`, `ended` and `unknown`. A `quiet_minutes` value adds an amber line under it, "Quiet for 32 min". Nothing is red.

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

## Manage Sessions header and filters

`SessionsPage` draws `SessionsHeader` (the title and a `ButtonSelector` view switch: All sessions, Timeline, Issues with the open-issue count from `useOpenIssueCount`) and, under it, the chosen view. The Timeline view is `TimelineView` (below); the Issues view is `IssuesView` (below).

The view and the filters live in one hook, `useSessionFilters` (`web/src/hooks/useSessionFilters.ts`), kept in the URL: `?view=`, `?range=`, `?months=`, `?project=`, `?status=`, `?flagged=1`, `?group=`. A default is left out, and `?session=` is untouched. The pure parts are in `web/src/lib/sessionFilters.ts`. `toApiParams(filters, view)` returns the query of `GET /api/timeline` (`range` or `months`, `project`, `status`, `flagged_only`), so the Timeline, Issues and report views reuse it. The All list gets no `range` or `months`, because it has no time window. Chosen months replace the range. Clear resets the filters but keeps the view and Group by.

`SessionsFilterBar` is the collapsed bar every view shows: a Filters button with the count of filters set, a one-line summary (`summarizeFilters`), Clear, and on the Timeline a Group by (Time or Project) that stays visible while the panel is closed. The panel holds Range (not on the All list; "Months" opens a popover of the last 12 months), Project, Status and a Flagged only toggle. The All list adds its Version, Branch and Worktree multiselects and puts its search box at the right of the bar. Its extra filters count in the summary and Clear resets them too.

### Timeline view

`TimelineView` shows the shared Filters bar, a summary strip (`TimelineSummary`) and the session cards (`TimelineCard`), reading `GET /api/timeline` through `useTimeline` (refreshed every 15 s while the tab is visible) with `toApiParams`. The pure parts are in `web/src/lib/timeline.ts`:

- **Bands.** `buildTimeline` sorts cards by last activity, newest first. Sessions that are not Completed or Handed over go in Now. Completed and Handed over cards updated after the last visit go in Since you left, under a marker ("You were last here at ..."). Everything else goes in a band per day (Today, Yesterday, the date). With no remembered visit there is no Since you left band and no marker.
- **Last visit** is kept in the browser's `localStorage` (`ledger.timeline.lastVisit`). It is read once when the view opens and written when the view closes or the page is hidden, so the marker does not move while you read.
- **Summary strip.** Five tiles (Working, Working in background, Needs you, Handed over, Completed) from the API `counts`, which ignore the Status filter. Needs you is outlined amber while any session waits. Completed adds how many finished since the last visit.
- **Card.** The action row sits at the bottom of the card. Title, status (`StatusBadge` with its Quiet warning; a finished session reads Completed), project and branch, the meta line (start, run time or duration), Why (the first prompt), and a Now row with the latest checkpoint or, when there is none, "Nothing to report yet" and when the first summary is due (one hour after the start). Open in terminal (a live card, and only when `GET /api/meta` says the page is served to this PC) posts to `POST /api/sessions/{id}/focus-terminal`; when that answers 409 it opens the existing Resume dialog for the session instead (`useResumeFlow().openTransfer`); any other failure shows a short message. Open session card sets `?session=` and so opens the existing `SessionDialog`. Show checkpoints (only when the session has any) loads `GET /api/sessions/{id}/checkpoints` and lists them oldest first, with the start on top; a note a session wrote itself reads "Note from the session". A handed-over card has Read handover, which loads `GET /api/sessions/{id}/handover`. A failed latest checkpoint shows a notice on the card with the reason and a Retry button, which posts to `POST /api/sessions/{id}/checkpoints/retry` (`useRetryCheckpoint`) and then reloads the Timeline; a 409 "Nothing new to summarise" shows under the button. A card with a handover shows Read handover (a card that ended keeps it), and on this PC also Resume from handover (`useResumeFromHandover`: posts to `POST /api/sessions/{id}/resume-from-handover`, then opens the new session in Terminals; a refusal shows under the card) and Resume session (the existing Resume flow, which keeps the full context). A Your turn card whose handover failed shows a "Handover failed" chip beside its status and a notice with the reason and a Retry button (`useRetryHandover`, `POST /api/sessions/{id}/handover/retry`); a remote device sees neither Retry nor the Resume buttons. A card with flagged issues shows how many. On this PC it also has a flag icon button (filled once the session has an unresolved issue) that opens the Flag an issue dialog; a remote device has none.
- **States.** No sessions at all explains that the Timeline fills as sessions run. A filter that matches nothing names the filters on and offers Clear filters. An empty Since you left band says nothing new happened since the last visit.
- **Result row.** An Ended card also shows the pull request of its branch under Result ("Pull request #12 · merged"), read with `useOutcome` from `GET /api/sessions/{id}/outcome`.
- **Not drawn yet.** Flag an issue belongs to a later change of issue #147.

### Progress report (Group by Project)

With `?group=project` on the Timeline, `SessionsPage` draws `ReportView` instead of the cards: the shared Filters bar, a Progress report heading with the range, Copy as text, and one section per project. It reads `GET /api/progress-report` through `useProgressReport` (same filters as the Timeline, with `include_ongoing=true`, refreshed every 15 s). A section lists Completed tasks (time, title that opens the session card, Why, pull request) and Still going (status badge, note, branch). A project with no completed task shows an empty state and, unless months are chosen, a Try Past week / Past month link to the next range. When no session matches, the page says so and offers Show all sessions. Copy as text copies the API's `markdown` unchanged (the web never writes its own Markdown) and shows it in a preview with the count; it is disabled, with the reason, when nothing was completed. The No months state is the Months picker of the Filters bar: the report keeps the previous range until a month is ticked.

## All

`AllList` debounces its search box (`useDebouncedValue`, 300ms). It drives `Version`, `Branch` and `Worktree` `FilterMultiselect`s from the API's option lists; `Project`, Status and Flagged only come from the shared filters and go to `GET /api/transcripts`. A `FilterMultiselect` is a `<details>`-based checkbox list, so no popover or portal machinery is needed. The list pages 50 at a time through `useTranscripts`'s "Load more".

Its columns are Project, Title, Updated, Messages, Cost, Context, Model, Branch, Worktree, Status and Actions. Every column except Status and Actions is sortable. Session ID, Started and CLI version are not columns: they moved to the session card, which frees width for Title, the widest column, wrapping to two lines. Status holds the row's `StatusBadge` from the typed `status` the list returns (nothing for an ended session, as in the design; an older backend with no `status` gets the old Live pill), with "In Terminals" in small text under it. Actions holds Resume when terminal access is ready (see Resume below). The Version filter stays in the filter bar until the open question on it is decided.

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

### Flagging and the Issues view

- **Flag an issue dialog** (`FlagIssueDialog`). Tag (Issue found or Bookmark), a note, the session point it links to, then one Next step: Start a new session, Write an issue or Just bookmark. The primary button is disabled until a step is chosen and then reads Start session, Create issue or Save bookmark. Choosing a step calls `POST /api/issues/draft`; the prompt, issue title and body it returns are editable. Start a new session picks a repo and either a New worktree (name made from the title, type `fix`) or an existing folder of that repo from the start targets, and has Copy prompt. Nothing is saved before the primary button; it then saves the flag (`POST /api/issues`) and runs the step (`useStartIssueSession` or `useWriteIssue`). A failed step keeps the flag, shows the reason and offers Retry, which does not save the flag twice. Cancel keeps nothing. The Done state has Show in Issues.
- **Issues view** (`IssuesView`). The shared Filters bar with an Open/All switch (Open hides Resolved). Range applies to when the issue was flagged; Project and Status to the session it was found in; Flagged only has no effect. Each row shows its status (Open, In a session, Filed as issue, Resolved), repo, where it was found and the sessions that carry it. On this PC a row offers Start a session, Write an issue (until filed) and Mark resolved or Reopen; these open the same dialog on the existing issue, without the tag and note. Selecting a row opens a trace: the flag and what happened since. A remote device reads the list and trace and has no actions. The header's Issues count is the issues that are not resolved.
