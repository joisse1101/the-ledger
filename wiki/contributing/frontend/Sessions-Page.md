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

The Status column draws `StatusBadge` from the API's typed `status`: an icon and `status_label` (never the raw registry word), blue for the working statuses, amber for `needs-you`, green for `your-turn`, muted for `handed-over` and `ended`; an ended row shows its Ended badge too. A row with no typed status (a registry word the Ledger does not list) gets no badge. A `quiet_minutes` value adds an amber line under it, "Quiet for 32 min". Nothing is red.

A session whose `kind` is `bg` (a background session with no window) also gets a neutral **bg** pill (`compact-badge bg-badge`) beside its project name, with the hover title "Background session, no window". It sits in the Project column, so it shows on table rows and on cards, where the Kind column is hidden. Interactive and unknown kinds show no pill.

The Live list shows one row per session. `/api/live` sends one item per session, with a `pids` array holding every process id that runs it (the main one first). The page rows are keyed by session id, so a repeated id would leave stale duplicate rows behind when the list re-sorts. `useLive` therefore also keeps only the first item per session id, through a `select` function (`dedupeLiveSessions` in `web/src/api/queries.ts`).

The PID column shows every id in `pids`, joined with ", ", for example "4100, 5200" when two processes run one session. It falls back to the single `pid` when `pids` is missing, as from an older backend.

The Live list (not All) also gains an **Auto-approve** column that marks sessions with it on. The column appears only once `/api/meta.relay_hook_seen` is true, and on narrow cards it is a badge instead.

### The panel under the list

Selecting a row renders `LiveSessionPanel` under the list, not in a dialog. The panel holds `LiveControl`, a control-only view. The panel reads the Live list from the query cache with `auto: false`, so only `LiveList`'s switch drives polling.

### The pending prompt

`LiveControl` shows the session's oldest pending prompt, drawn by `DecisionPrompt`. A permission prompt offers Approve and Deny with an optional reason. Approve (and Send answer for a question) is the prompt's one primary action (`button-primary`, kept while it reads "Sending…"), and Deny stays the quiet red `button-danger`. An `AskUserQuestion` offers the real options, multi-select and free text. The prompt logic is in `web/src/lib/prompt.ts`.

`usePendingDecision` polls while it is mounted. If a prompt vanishes without this view having answered it, the view says the session already moved on instead of going blank, and a 409 says the same. It shows nothing on a non-local device while Remote mode is off.

`LiveControl` also has an "Open repo window" button (`useOpenRepo`) and a "Last auto-approved: tool at time" line.

### Auto-approve

`AutoApproveControl` sits beside the panel's title and is a per-session **Auto-approve** switch (`useSetAutoApprove`). It is a switch only on the machine running the app, because the server accepts the change only from this PC. On any other device it is read-only "Auto-approve on" text, and a refusal from the server shows its message. It is shown nowhere until `/api/meta.relay_hook_seen` is true.

### Remote mode control

`LiveList` carries `RemoteModeControl`. On the machine running the app (`is_local`) it is a switch. Elsewhere it is read-only text such as "Remote mode: on, 7h left".

The switch drives the whole of Remote mode through `POST /api/remote-mode`. It shows the starting step ("Starting Docker…") or the failure reason from `/api/meta.remote_mode`, and it stays checked while starting so it can cancel.

Once Remote mode is `ready`, a **Show QR** button opens `RemoteQrDialog`. The dialog uses `useRemoteQr`, which fetches `/api/remote-mode/qr` only while it is open. It shows the code and the address, never the token. When the response's `addresses` lists more than one entry (Tailscale and LAN), a `ButtonSelector` above the code switches between them, with Tailscale selected first; the image and the address under it follow the choice. With one entry there is no control. The choice lives in the dialog body's state, so it resets to Tailscale each time the dialog opens.

## Manage Sessions header and filters

`SessionsPage` draws `SessionsHeader` (the title and a `ButtonSelector` view switch: All sessions, Timeline, Issues with the count of Waiting follow-ups from `useWaitingFollowUpCount`) and, under it, the chosen view. The Timeline view is `TimelineView` (below); the Issues view is `IssuesView` (below).

The view and the filters live in one hook, `useSessionFilters` (`web/src/hooks/useSessionFilters.ts`), kept in the URL: `?view=`, `?range=`, `?months=`, `?project=`, `?status=`, `?flagged=1`, `?group=`, and on the Issues view `?issue_status=`. A default is left out, and `?session=` is untouched. The pure parts are in `web/src/lib/sessionFilters.ts`. `toApiParams(filters, view)` returns the query of `GET /api/timeline` (`range` or `months`, `project`, `status`, `flagged_only`). `status` is `all`, `ongoing`, `handed-over` or `ended` (`StatusFilter`), and `?status=completed` from an older link is read as `ended`, so the Timeline, Issues and report views reuse it. The All list gets no `range` or `months`, because it has no time window. Chosen months replace the range. Clear resets the filters but keeps the view and Group by.

`SessionsFilterBar` is the collapsed bar every view shows: a Filters button with the count of filters set, a one-line summary (`summarizeFilters`), Clear, and on the Timeline a Group by (Time or Project) that stays visible while the panel is closed. The panel holds Range (not on the All list; "Months" opens a popover of one year at a time with Previous and Next year (Done stays off, with the reason, until a month is ticked)), Project and a Flagged only toggle; Status is not in it (it has its row).

Status has its own row, `StatusFilterRow` (a `ButtonSelector` with a count on each option: All, Ongoing, Handed over, Ended), drawn beside the Filters button on All sessions, the Timeline and the Progress report, so it stays visible while the panel is closed. The counts come from the API's `status_counts` (`GET /api/transcripts`, `GET /api/timeline`, `GET /api/progress-report`) and ignore the Status choice. The choice is one value shared by the three views. It counts as a filter in the badge, is named in the one-line summary ("All statuses" when none is chosen) and makes Clear appear, and Clear resets it; the Issues view leaves it out. The Issues view has no session Status row; it shows the follow-up status chips instead (below). The All list adds its Version, Branch and Worktree multiselects and puts its search box at the right of the bar. Its extra filters count in the summary and Clear resets them too.

### Timeline view

`TimelineView` shows the shared Filters bar, a summary strip (`TimelineSummary`) and the session cards (`TimelineCard`), reading `GET /api/timeline` through `useTimeline` (refreshed every 15 s while the tab is visible) with `toApiParams`. The pure parts are in `web/src/lib/timeline.ts`:

- **Bands.** `buildTimeline` sorts cards by last activity, newest first. Sessions that are not Ended or Handed over go in Now. Ended and Handed over cards updated after the last visit go in Since you left, under a marker ("You were last here at ..."). Everything else goes in a band per day (Today, Yesterday, the date). With no remembered visit there is no Since you left band and no marker.
- **Last visit** is kept in the browser's `localStorage` (`ledger.timeline.lastVisit`). It is read once when the view opens and written when the view closes or the page is hidden, so the marker does not move while you read.
- **Summary strip.** Six tiles in the board order (Working, Working in background, Needs you, Your turn, Ended, Handed over) from the API `counts`, which ignore the Status filter. Working and Working in background say "right now" (Working says "N quiet" while some are quiet), Needs you and Your turn say "since HH:MM" for the oldest such session, Ended and Handed over say "in this range". Needs you is outlined amber while any session waits. The band lines read "working right now", "changed while you were away" and "seen before"; the meta line reads "Started HH:MM · working N" or "· ran N".
- **Card.** The action row sits at the bottom of the card. Title, status (`StatusBadge` with its Quiet warning; a finished session reads Ended), project and branch, the meta line (start, run time or duration), Why (the first prompt), and a Now row with the latest checkpoint or, when there is none, "No summary yet. Press Summarise when you want one." Copy resume command is the first button of the action row (see [Copy resume command](#copy-resume-command)). Open session card sets `?session=` and so opens the existing `SessionDialog`. Show checkpoints (when the session has any, or has a start time, so its Started row can be flagged) loads `GET /api/sessions/{id}/checkpoints` and lists them oldest first, with the start on top; a note a session wrote itself reads "Note from the session". A handed-over card has Read handover, which loads `GET /api/sessions/{id}/handover`. Summarise and Write handover (normal buttons, `useClaudeActions` in `ClaudeActions.tsx`) follow Copy resume command. Nothing calls Claude until the user confirms: pressing a button opens `ClaudeRunDialog`, which first asks the estimate route (`useClaudeEstimate`, `POST /api/sessions/{id}/checkpoints/estimate` or `POST /api/sessions/{id}/handover/estimate`) and shows the model, about how many tokens go in, the reply cap and the plan-usage warning; Cancel, Esc and a backdrop click run nothing. Confirm posts `{confirmed: true}` (`useStartClaudeRun`, `POST /api/sessions/{id}/checkpoints/summarise` or `POST /api/sessions/{id}/handover/write`), and the card then shows Running (polled every 2 s while any card runs), Done or Failed with Retry, which goes back through the dialog. A button is off when the card's `claude.summarise` or `claude.write_handover` says so, and the reason shows as text beside it: "A turn is running. Wait until it ends.", "Answer the question first.", or "Nothing new was said since the last summary at HH:MM, so there is nothing to summarise (no call is made)." (the estimate can also answer nothing new, which closes the dialog into that line). A handed-over card reads Write handover again. A remote device sees both buttons off with "Only on the PC the Ledger runs on." because the server refuses the routes there too. A card whose last handover attempt failed shows a "Handover failed" chip beside its status and a notice with the reason and a Retry button that goes back through the confirmation; a remote device does not see Retry. A card with a handover shows Read handover (a card that ended keeps it). A failure where Claude gave no usable answer reads "Claude did not answer." (`claudeFailureReason`); the stored reason stays on the server. A card with any flag shows a tag "N flagged" beside its status (`flag_count`: message flags, checkpoint flags, and follow-ups on the session itself that are not Done). When the newest follow-up flagged in the session (`latest_follow_up`) is a Fix later, it shows as "Fix later: <title> · <status>", and the title opens the Issues view on it (`?view=issues&issue=<id>`); a bookmark shows no line. A handed-over card shows "Result" like an ended one, "Handover written Tue 15 Dec 03:12 · <file>", and Read handover next to Copy resume prompt (`useReadHandover`); a working card says "No resume command while this session is working." A "Summary failed" chip sits beside the status badge while the last summary failed. On this PC it also has a flag icon button (filled once `flag_count` is above zero) that opens the Flag an issue dialog; a remote device has none.
- **States.** No sessions at all explains that the Timeline fills as sessions run. A filter that matches nothing names the filters on and offers Clear filters. An empty Since you left band says nothing new happened since the last visit.
- **Result row.** An Ended card also shows the pull request of its branch under Result ("Pull request #12 · merged"), read with `useOutcome` from `GET /api/sessions/{id}/outcome`.
- **Not drawn yet.** Flag an issue belongs to a later change of issue #147.

### Progress report (Group by Project)

With `?group=project` on the Timeline, `SessionsPage` draws `ReportView` instead of the cards: the shared Filters bar, a Progress report heading with the range, Copy as text, and one section per project. It reads `GET /api/progress-report` through `useProgressReport` (same filters as the Timeline, with `include_ongoing=true`, refreshed every 15 s). A section lists Completed tasks (time, title that opens the session card, Why, pull request) and Still going (status badge, note, branch). A project with no completed task shows an empty state and, unless months are chosen, a Try Past week / Past month link to the next range. When no session matches, the page says so and offers Show all sessions. Copy as text copies the API's `markdown` unchanged (the web never writes its own Markdown) and shows it in a preview with the count; it is disabled, with the reason, when nothing was completed. Summarise missing notes (`SummariseMissingNotes.tsx`, `useSummariseMissingNotes`) sits beside Copy as text. The report payload carries `missing_notes` (`count`, `session_ids`) and `run` (the batch state); the finished rows in `session_ids` show "No summary yet", and a line says waiting sessions stay under Still going and are never summarised here. The button asks for one combined estimate (`POST /api/progress-report/summarise-missing/estimate`, `useReportEstimate`) in `ClaudeRunDialog` ("Summarise N sessions with Claude Haiku?", tokens "in total"); when more than 10 are missing it says "the 10 newest of N" and that the rest remain. Confirm posts the report's filters with `confirmed: true` (`useStartReportRun`); `useProgressReport` then polls every 2 s while `run.state` is running, and the page shows Running k of N, then Done. A failed session is named ("1 of 2 failed: <title>. The 1 that worked is saved."), and Retry failed ones opens the dialog for a new combined estimate of just those ids (`session_ids`). With nothing missing the button is off with "Every finished session already has a summary."; on another device it is off with "Only on the PC the Ledger runs on.". The No months state is the Months picker of the Filters bar: the report keeps the previous range until a month is ticked.

## All

`AllList` debounces its search box (`useDebouncedValue`, 300ms). It drives `Version`, `Branch` and `Worktree` `FilterMultiselect`s from the API's option lists; `Project`, Status and Flagged only come from the shared filters and go to `GET /api/transcripts`. A `FilterMultiselect` is a `<details>`-based checkbox list, so no popover or portal machinery is needed. The list pages 50 at a time through `useTranscripts`'s "Load more".

Its columns are Project, Title, Updated, Messages, Cost, Context, Model, Branch, Worktree, Status and Actions. Every column except Status and Actions is sortable. Session ID, Started and CLI version are not columns: they moved to the session card, which frees width for Title, the widest column, wrapping to two lines. Status holds the row's `StatusBadge` from the typed `status` the list returns (an ended session shows the Ended badge; a row with no readable status shows none; an older backend with no `status` gets the old Live pill). Actions holds Copy resume command (see [Copy resume command](#copy-resume-command)). The Version filter stays in the filter bar until the open question on it is decided.

In the table, the row's select button sits in the Title cell (`AllList` passes `selectColumn="title"`), so the Project cell holds no button. Under the list, a "* Estimated cost." note explains the asterisk on a cost figure. It shows when a listed session's cost is an estimate, and also when an open session has subagents, because a subagent's cost is always an estimate.

### Helpers in the list

The list contains only top-level sessions and orphans (a child whose parent is in neither store). A child session has no top-level row and shows only beneath its parent. Rows carry `parent_session_id`, `subagent_count` and `child_count`, so the expand control needs no extra request.

A session with either count above zero gets an expand toggle (`ExpandToggle`) in its Title cell, with a caption such as "3 subagents · 1 child session". The toggle is a sibling of the select button, so using it never opens the card. `ListTable` supports this through three optional props, `rowLeading`, `rowCaption` and `renderSubRows`, which only the All list passes. Narrow cards ignore them: below 640px the All page is not shown at all (see [Pages](#pages)).

Expanded, `HelperRows` (`SessionHelperRows.tsx`) adds rows to the same table, so each figure lines up under its column. Cost goes under Cost, model under Model, and "Started HH:MM:SS" under Updated. A subagent's cost is marked as an estimate. A session's own row always shows its own cost.

- Subagents come first, from the tree in `useSessionHelpers`. A nested subagent always shows beneath the one that started it, with no toggle.
- Child sessions follow. A child that has helpers has its own toggle, and expanding it fetches that child's helpers.
- A "Total with children" row closes the session, only when it has child sessions. It adds the child sessions' costs at every depth (`useChildSessionsCost`) and never adds subagents again, because the session's cost already includes them.

The open ids are one `Set` in `AllList`, shared by top-level rows and children. `useSessionHelpers` reads `GET /api/sessions/{id}/helpers`, which reads SQLite only, so expanding never re-parses a transcript. The query keys start with `session-helpers`, and a refresh or a delete invalidates them.

### Copy resume command

`CopyResumeCommand.tsx` holds the one copy flow that the Timeline card, the All list's Actions column and the session card share. `useCopyResume` builds two lines from the row's `folder` and `session_id`, `cd "<folder>"` then `claude --resume <session id>`, and writes them with `navigator.clipboard.writeText`. `folder` is the folder the session was started in, not the last working folder, and `folder_exists` says whether it is still there; both come from the server with every transcript row, Timeline card and session recap, so no row asks anything on load.

After a copy the button reads "Copied" with a check icon for two seconds (`COPIED_MS`) and the status line under it reads "Resume command copied. Paste it in a terminal." (`role="status"`). The line keeps its height when empty, so nothing jumps, and no toast appears. If the write fails, for example on a page served over plain http where the browser has no clipboard, the line says so instead of "Copied". When `folder_exists` is false, or `folder` is empty, the button is disabled, nothing is copied and the line reads "Folder no longer exists".

`showsResumeCommand` hides the button on a Working or Working in background session and shows it for every other status, on this PC and on remote devices. A row with no typed status (an older backend) counts a live session as working. The Timeline card puts the labelled button first in its action row. The All list's Actions cell holds a small icon button; its status line is for screen readers only, and pressing it does not open the row. The session card shows the labelled button under its header, with the exact two lines in a `<pre>` labelled "Command that Copy resume command copies"; the session response carries no status, so it hides the block while `live` is true.

## Session detail

A row opens `SessionDialog`, a native `<dialog>`. It opens with `showModal()`, so Esc, focus-trapping and an inert background come for free. CSS turns it into a full-screen sheet under 640px. It stays mounted across selections, so a poll updates it in place without losing scroll position.

The dialog is the session card. It shows these, top to bottom:

- The session ID under the title. The list has no Session ID column.
- The recap block. It leaves out the session title, because the dialog heading already shows it. On a child session it starts with a "Started by" link that opens the parent's card (`onOpenSession`, which `SessionsPage` wires to the `?session=` URL). Then come First prompt and Last message from Claude, each cut to three lines with an ellipsis by the `clamp3` class and the full text in the `title` tooltip.
- The stats, in three groups: When (Started, Last updated), Size (Messages, Tokens per message, CLI version from the recap's `version`) and Cost. When the session has child sessions, the Cost headline is "Total with children" (`total_with_children` from the detail response), with "This session's cost" beneath it. Otherwise the headline is the session's own cost. A line under the stats says what the figures include.
- The `Detail` section.
- `Helpers`, folded by default, so a session with many subagents keeps a short card. It lists the subagents (nested ones indented) and the child sessions with their model, start time and cost. A child session there opens its own card. It is built from the detail response, not from `useSessionHelpers`.
- `MessagesSection`, described under [Messages and flags](#messages-and-flags), between the `Detail` section and Helpers (only when the transcript could be read).
- `DeleteControls`, described under [Delete](#delete).

The cost tooltip (`estimatedCostTooltip` in `web/src/lib/format.ts`) says an estimate covers the session's main thread and its subagents, and only models this app recognizes.

`Detail` holds these:

- The current-context figure.
- `TokensChart`, described under [Chart](#chart).
- The pinned `ContextBreakdownPanel`.
- The "All responses" table.
- The "what filled the context" tables, by tool and largest increases.

## Messages and flags

`MessagesSection` (`web/src/components/sessions/MessagesSection.tsx`) lists the session's text and tool-result messages in order, with role (Your prompt, Assistant reply or Tool result), time and text. It reads `GET /api/sessions/{id}/messages` through `useSessionMessages`, 100 raw messages at a time. The offset counts tool calls too, so Load more asks for the page's `next_offset`, never for the number of messages shown. When the session has flagged messages, the header shows a tag "N flagged messages". The count is `flagged_total` from the messages route: every flag of the session, not only the pages loaded.

`?message=<index>` is a deep link (the Issues view's Open message sets it with `?session=`). `SessionsPage` reads it and passes it as `focusMessage`. The section then starts at `floor(index / 100) * 100` instead of 0, scrolls that message into view and focuses it. Closing the card or leaving for the Issues view drops the parameter.

Each message has one flag button named for its message, such as "Flag this message, your prompt at 01:10". A message has at most one flag, and a flag makes exactly one follow-up.

- **Not flagged.** An empty flag, hidden until the pointer is on the message or the focus is inside it (`:hover` and `:focus-within`). Under `@media (hover: none)` it is always shown. Pressing it opens the Flag an issue dialog in message mode.
- **Hovered.** The message border takes the accent colour and the tooltip reads "Flag this message".
- **Flagged.** A filled flag that stays visible, and a chip with the follow-up's kind and status, such as "Bookmark · Waiting". The chip sets `?view=issues&issue=<id>` and closes the card, so the Issues view opens with that follow-up selected.
- **Pressed.** Pressing a filled flag opens a small panel (`aria-expanded`) with the follow-up's title, kind, status and flag time, Show in Issues and Mark done (`POST /api/follow-ups/{id}/done`). After Mark done the panel offers Undo, which sends the answer's `action_id` to `POST /api/follow-ups/{id}/undo`. The flag stays filled.

A remote device (`useMeta().is_local` false) sees the filled flag and the chip, but no button to flag or change, because the server refuses those routes there too.

### Evidence on a follow-up

The Issues trace has an Evidence section, "Evidence · N items" (`IssueEvidenceList.tsx`). It lists the follow-up's `flags` and its `handover_written` steps together, oldest first, and is left out for a follow-up with neither. A message item reads "From a message <time> · <role or tool result> · flagged by you HH:MM", with the session title, the note and the excerpt. Open message sets `?session=<id>&message=<index>`, which opens that session's card at the message. A checkpoint item reads "Checkpoint <time> · flagged by you HH:MM" (the Started row reads "Started row"). Open checkpoint sets `?view=timeline&checkpoint_session=<id>&checkpoint=<id or started>`; `TimelineView` passes that row to the matching card, whose history opens and scrolls to it. Open checkpoint also drops `?group=`, because Group by Project draws the progress report, which has no cards. When the session is not on the Timeline with the current filters, the Timeline says so and offers "Clear filters to show it". A handover item has Read handover, which reads that step's own file (`GET /api/sessions/{id}/handover?file=`). When the session was deleted the text stays and these buttons are disabled with "Session deleted. The text stays."

### Handover follow-up and Copy resume prompt

Writing a handover also makes a Handover follow-up, with no Claude call. `HandoverIssueLine.tsx` shows it on the card and the session card ("Handover follow-up: <title> · <status>", opening it in the Issues view), and the chip "Resumes follow-up: <title>" on a session that carries it. On the session card the line also reads "Done, continued in <session>. Trace: handover written <day time>, picked up <time>." from `handover_trace`. When the follow-up could not be made, the line reads "Handover written. The follow-up could not be created. The handover still stands." with Retry creating the follow-up (`POST /api/sessions/{id}/handover/follow-up`, local only). The Write handover confirmation carries "It also creates a follow-up to track resuming." and the finished run reads "Handover written. Follow-up created: <title>".

`CopyResumePrompt.tsx` copies the three-line resume prompt the server builds (`resume_prompt` on a card's `handover`, never the handover text). It shares `useCopiedText` with Copy resume command: "Copied" with a check icon for two seconds and the inline status "Resume prompt copied. Paste it into Claude Code.", no toast. It is absent where no handover exists, and disabled with the server's reason where it cannot work ("No handover file was saved") or the session is deleted. It is on the Timeline card, the session card, a handed-over row of the All list and the handover follow-up.

### Handover follow-up in the Issues view

For a follow-up of kind `handover`, `HandoverIssueParts.tsx` draws the resume actions from `followUp.handover`. While it is not Done they are Copy resume prompt, Copy resume command, Open session card and Link a live session, with the next step under the facts. A Done one offers Open session card only, on the session that continues it, beside Undo link, Undo (after Mark done) and Reopen. A deleted session disables both copy actions with "Session deleted. There is nothing to resume." and has no Open session card or link button. Copy resume command is disabled with "Folder no longer exists" when the folder is gone, while Copy resume prompt stays on. `LinkSessionDialog.tsx` lists the live sessions and posts to `/api/follow-ups/{id}/link`; a 404 reads "Session not found. It may have ended or been deleted. Pick another one." with Try again. The "For tools (proposed)" panel has Copy as text (local time; the MCP tool `get_issue_trace` returns the same facts in UTC).

### Checkpoint flags

`CheckpointHistory` (`web/src/components/sessions/CheckpointHistory.tsx`, opened by Show checkpoints on a Timeline card) puts a flag on every row, the Started row and a note the session wrote included, except a failed summary. The flag button is 44 px (`var(--tap)`), named for its row ("Flag the checkpoint at 07:50") and has the tooltip "Flag this checkpoint". It shows only on this PC; a remote device sees which rows are flagged but gets no controls (`canFlagRows`, from `useMeta().is_local`). The flags come from `GET /api/sessions/{id}/checkpoint-flags` (`useCheckpointFlags`); every write hook refreshes the flags, the Timeline and the follow-ups.

- **Flagging.** The button opens a box under the row: a choice of Fix later or Bookmark (Bookmark at first), "What do you see here? (optional)", one line of up to 140 characters, and a counter ("38 of 140 used."). Past the limit the counter becomes "152 of 140 used. Shorten it by 12 characters to save.", the field gets a red border (`aria-invalid`) and Flag checkpoint is disabled; nothing is cut off. An empty note is allowed. Saving posts `{checkpoint_id, kind, note}` (`{started: true, ...}` for the Started row) and shows a toast "Flagged 07:50. It is saved with your note."
- **A long history.** With more than four entries only the newest four show, and a line "N earlier entries hidden here" with Show earlier opens the rest (`COLLAPSED_ROWS`). The row a follow-up's Open checkpoint points at is never hidden. Flagged only lists every flagged row, folded or not.
- **Flagged rows.** A filled flag, "Flagged" with the time, the note in a quiet box, the follow-up's kind and status with Show in Issues, Edit note and Mark done. A flag cannot be removed. Mark done shows a toast with Undo. The marker on the time line turns to the warning colour. The history header reads "Checkpoint history · N entries · M flagged checkpoints" (the Started row counts as an entry). The Flagged only toggle keeps the flagged rows and says "Showing M of N." with Show all.
- **Failures.** A failed save shows under the row, as an alert with Retry: "Couldn't save the flag on 07:50. Nothing changed. Try again." (the note stays in the box).

Toasts are the shared `Toast` (`web/src/components/Toast.tsx`): fixed to the bottom of the window so nothing moves, `role="status"`, gone after five seconds or when an action is pressed.

### Notes

A note is something the user writes, not something the Ledger wrote. It is drawn by `NoteCard` with a dashed border, a pen icon and the words "Note by you" with its type (Log or Thought), and its next action comes first, on a tinted bar with an arrow. The note controls show only on this PC (`useMeta().is_local`); a remote device reads the notes and has no way to change one, and the server refuses its writes.

- **Quick note** (`QuickNote`). One field under the view switch of the Timeline (`TimelineNoteBar`), and on each Timeline card and the session card through `useSessionNote`, where Add note opens the same field tied to that session. While text is typed the type chips (Log, Thought, Thought chosen) and Save appear. Enter saves with `POST /api/notes`, empties the field and shows the line "Saved as a Thought at 08:12." with Add details and Undo. Enter on an empty field saves nothing and says "Write something first. Nothing was saved."
- **The form** (`NoteForm`). A dialog with Type and its hint, "What do you want to remember?", an optional Session, Next action, and Remind me: the chips Tomorrow and Next Monday and Pick a date fill the date input, and typing a date clears the chip. Save note stays enabled. A blocked save keeps every field and shows the reason under it with an icon: "Write something first. A note can't be empty." (and focuses the text) or "Pick today or a later day." Add details on a saved quick note opens the form on that note (`PATCH /api/notes/{id}`; the type is fixed) and Cancel leaves the note as it was.
- **Quick note.** After Enter the field empties and an inline line reads "Saved as a Thought at 08:12." with Add details and Undo (AddNote board, A1); it is not a toast. The form (frame C) uses the toast below.
- **Toasts.** The shared `Toast` says what was saved, for example "Saved Log on <session>. Reminder: Wed 16 Dec.", with Show in Timeline (sets `?note=<id>`; `NotesSection` scrolls to that note and marks it) and Undo (`DELETE /api/notes/{id}`). A failed save keeps the form open and shows "Couldn't save the note. Your text is still in the form. Try again." with Retry.
- **On the Timeline** (`NotesSection.tsx`: `DueToday`, `TimelineNote`, `NotesEmpty`). Notes sit inside the bands, mixed with the session cards in time order, newest first (`buildTimeline(cards, lastVisit, now, notes)` in `web/src/lib/timeline.ts`). A note tied to a session that is in Now goes in Now, any other note newer than the last visit goes in Since you left, and the rest go in the band of their day; a day with only notes still gets a band, and a band's sub line adds "N notes". `bandNotes` in `web/src/lib/notes.ts` picks the notes: no due ones (they sit in Due today, once), and none while a Status filter or Flagged only is on; Range and Project narrow them too. **Due today** is a card at the top with "N reminders" and, for each note due (`GET /api/notes/due`), Done, Snooze 1 hour and Snooze to tomorrow, until the user presses one. A note card has a dashed border, a "Note by you" tag with its type, the time, its text, its next action on a tinted bar, and the Session, Follow-up (a note tagged before follow-ups) and "Remind Wed 16 Dec" lines; every note has an Edit button (the form opens on it). The buttons are text links with a 44 px target (`--tap-flag`) and the card uses theme tokens only, so it reads in the dark theme. With no notes and no reminders it says "No notes yet" and offers Add note.
- **In a session's history.** `CheckpointHistory` lists that session's notes (`GET /api/notes?session_id=`) as `NoteCard`s under the rows, hidden by Flagged only.
- **In Issues.** A follow-up's steps include its `notes`, in time order, with "From <session>".

The hooks are `useNotes`, `useDueNotes`, `useCreateNote`, `useUpdateNote`, `useUndoNote`, `useDoneNote` and `useSnoozeNote` in `web/src/api/queries.ts`; every write refreshes the notes, timeline and follow-ups keys. The date and wording helpers are in `web/src/lib/notes.ts`.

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

- **Flag an issue dialog** (`FlagIssueDialog`). A Tag (Issue found or Bookmark, on a Timeline card only), a note, the session point it links to, then one Next step: Copy a prompt, Write an issue or Just bookmark. The primary button is disabled until a step is chosen and then reads Copy prompt, Create issue or Save bookmark. Choosing a step calls `POST /api/follow-ups/draft`; the prompt, issue title and body it returns are editable. Copy a prompt and Write an issue pick a repo from `/api/repo-targets`; with no repos the Repo select gives way to "No repos are available. Add a project first." and the primary button stays disabled. Nothing is saved before the primary button. Write an issue makes a Fix later, whatever the Tag says, because a GitHub issue belongs to a Fix later only; the other two make a Bookmark. From a Timeline card the dialog flags the session (`POST /api/follow-ups`) and, for Write an issue, then calls `POST /api/follow-ups/{id}/github-issue`; if that second call fails it says "The follow-up was saved and the GitHub issue was not.", and Retry sends only the second call.
- **Flag a message** (`FlagIssueDialog` with the `message` prop, opened from the flag on a message). It shows the evidence first: the session title, the role and time, and the message excerpt. Then "What did you notice?" and "Points to: <session title>, message at HH:MM", and the same Next step. A bookmark needs no note; a prompt and an issue are drafted from the note, so they do. The only save is `POST /api/sessions/{id}/message-flags` with `{index, kind, note}` and, for Write an issue, `github_issue`. The server creates the GitHub issue first, so when that fails nothing is saved: the dialog stays open with the note and title kept, reads "Couldn't create the issue. The message is not flagged and nothing was saved." and the button reads Try again. Write an issue shows the repo and a Title, with no Body field (the drafted body is still sent).
- **Issues view** (`IssuesView`). The shared Filters bar, whose panel here holds only Range (when the follow-up was flagged) and Project (the follow-up's `project`). Under it `IssueStatusChips` (a `ButtonSelector`) show All, Waiting, Picked up and Done, each with its count over what Range and Project leave in; All counts Done ones too. The chip is kept in `?issue_status=` (All leaves no parameter). A chip with nothing says, for example, "No follow-up is Picked up". A legend, "What the statuses mean", explains the three statuses. Each row shows its kind, status, project, where it was flagged, the session that continues it and the GitHub link. On this PC a row that is not Done offers Mark done, "Copy a prompt for this follow-up" and, for a Fix later with no GitHub link, Write an issue (the dialog on the existing follow-up). A Done row offers Reopen, and Undo when Mark done made it Done. A linked or picked-up session offers Undo link. Selecting a row opens a trace: where it was flagged, its [evidence](#evidence-on-a-follow-up) and its steps with the notes. A remote device reads the list and trace and has no actions. The header's Issues count is the follow-ups that are Waiting ("N waiting" while this view is open), and the view opens with its first follow-up selected so the trace shows. `useFollowUps` reads `GET /api/follow-ups` every 3 s.
