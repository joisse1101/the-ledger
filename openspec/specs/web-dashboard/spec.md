# web-dashboard Specification

## Purpose

The Ledger's dashboard as a web app: an Overview of all Claude Code usage, live and historical session lists with a per-session detail view, and a project list, with the ability to delete old sessions and projects. Requirements here capture the behavior the app already had so the move to a web front end can be checked for parity.

## Requirements

### Requirement: Three pages with persistent navigation
The app SHALL provide three pages, Overview, Sessions, and Projects, reachable from navigation that is present on every page, except that Sessions and Projects are not offered in the navigation on narrow screens (see the responsive-layout capability). The app SHALL open on the Sessions page. The current page SHALL be visibly indicated, SHALL be reflected in the address so that reloading or sharing the link returns to the same page, and SHALL survive the browser's back and forward buttons.

#### Scenario: Opening the app
- **WHEN** the user opens the app's root address
- **THEN** the Sessions page is shown and its navigation entry is marked as current

#### Scenario: Reload keeps the page
- **WHEN** the user is on the Projects page and reloads the browser
- **THEN** the Projects page is shown again

#### Scenario: Back button
- **WHEN** the user moves from Sessions to Overview and presses the browser's back button
- **THEN** the Sessions page is shown

### Requirement: Overview can be scoped by a time range
The Overview page SHALL offer the time ranges All time, Today, Yesterday, Past week, Past month, Past quarter, and Past year, defaulting to All time, and every statistic and chart on the page SHALL reflect only the selected range. A session SHALL be placed in a range by the local calendar date it started on (or, when it has no recorded start, the date it was last updated), not by a rolling window of hours. Today SHALL mean sessions that started on today's local date, and Yesterday SHALL mean sessions that started on yesterday's local date only. Past week, month, quarter, and year SHALL run up to and include today.

#### Scenario: Today is a calendar day
- **WHEN** the user selects Today at 00:05
- **THEN** sessions that started since midnight are counted and sessions that started at 23:50 the previous evening are not

#### Scenario: Yesterday excludes today
- **WHEN** the user selects Yesterday
- **THEN** only sessions that started on yesterday's local date are counted

#### Scenario: Empty range
- **WHEN** no session falls in the selected range
- **THEN** the page says no sessions were found for that range instead of showing empty charts

#### Scenario: Range applies everywhere
- **WHEN** the user changes the range
- **THEN** the summary figures, the project chart, and both bar charts all update to the same range

### Requirement: Overview shows summary figures
The Overview page SHALL show, for the selected range: the number of projects, sessions, and
messages; the average messages per session; the average, longest, shortest, and total session
duration; and the average, most expensive, cheapest, and total session cost. The longest, shortest,
most expensive, and cheapest figures SHALL each let the user find out which project and session ID
they belong to, by hover on a pointer device and by tap on a touch device. Cost figures SHALL be
shown in dollars with two decimals. When the most-expensive or cheapest figure names a session whose
own cost is a best-effort estimate rather than an exact, Claude-Code-reported figure (see "All
sessions list searches, filters, and sorts"), that figure SHALL be marked with an asterisk and a
tooltip explaining that it is an estimate.

#### Scenario: Extremes name their session
- **WHEN** the user hovers or taps the longest-session figure
- **THEN** the project name and session ID of that session are shown

#### Scenario: Costs are estimates in dollars
- **WHEN** the summary figures are shown
- **THEN** cost figures are shown in dollars with two decimals

#### Scenario: An extreme figure from an estimated session
- **WHEN** the most-expensive or cheapest figure names a session whose own cost is an estimate
- **THEN** the figure is marked with an asterisk and a tooltip explains that the amount is a
  best-effort estimate

### Requirement: Overview charts break usage down by project and by hour
The Overview page SHALL show a chart of session counts by project, a chart of messages and cost by project, and a chart of activity by hour of day. The project charts SHALL show the seven projects with the most sessions individually and fold every other project into a single "Other" entry. A given project SHALL have the same color in every chart, and "Other" SHALL always use the same neutral color. A session that ran in a Claude Code worktree SHALL be counted under the project of the repo the worktree belongs to, never as a project of its own, and its figures SHALL be included in that project's. The hourly chart SHALL bucket sessions by the local hour they started and show only the contiguous range of hours from the first to the last that has activity.

Each bar chart that pairs two measures on different scales SHALL express each measure as a percentage of its own peak so both share one axis, and SHALL carry a caption explaining that normalization. It SHALL NOT use two independent value axes.

#### Scenario: Tail of projects is folded
- **WHEN** the selected range has activity in ten projects
- **THEN** the project charts show the seven with the most sessions plus one "Other" entry covering the remaining three

#### Scenario: Project keeps its color
- **WHEN** a project appears in both the session-count chart and the messages-and-cost chart
- **THEN** it is drawn in the same color in each

#### Scenario: Two measures share an axis
- **WHEN** the messages-and-cost chart is shown
- **THEN** each measure is scaled to a percentage of its own peak on one shared axis, and a caption says so

#### Scenario: Quiet hours are trimmed
- **WHEN** all activity started between 9am and 6pm
- **THEN** the hourly chart shows only the hours from 9am to 6pm

#### Scenario: Worktree sessions count toward their repo
- **WHEN** a session ran in the worktree `add-wiki-docs` of the repo `the-ledger`, including one that
  changed directory into a subfolder of that worktree
- **THEN** the project charts count it under `the-ledger`, and no `add-wiki-docs` project is shown

### Requirement: Live sessions list updates itself
The Sessions page SHALL show a Live list of the Claude Code sessions currently registered on the machine, with each session's name, title, status, kind, process ID, context, and session ID, and SHALL refresh it automatically about every 2 seconds. It SHALL show when it was last refreshed and offer an Auto-refresh switch, on by default; while the switch is off the list SHALL keep showing its last data. The list SHALL NOT poll while the browser tab is hidden, and SHALL refresh immediately when the tab becomes visible again. When there are no live sessions it SHALL say so.

#### Scenario: A session's status changes
- **WHEN** a live session changes status while the Live list is open with Auto-refresh on
- **THEN** the list shows the new status within a few seconds without user action

#### Scenario: Auto-refresh off
- **WHEN** the user turns Auto-refresh off
- **THEN** the list stops changing and the last-refreshed time stops advancing until it is turned back on

#### Scenario: Hidden tab does not poll
- **WHEN** the browser tab is in the background
- **THEN** no requests for live sessions are made until it is visible again, and one is made as soon as it is

#### Scenario: Nothing running
- **WHEN** no Claude Code session is registered
- **THEN** the Live list shows a message that no sessions were found

### Requirement: All sessions list searches, filters, and sorts
The Sessions page SHALL show an All list of every session transcript on disk or preserved in the
transcript-history capability's durable store after being pruned from disk. The list SHALL show these
columns, in this order: Project, Title, Updated, Messages, Cost, Context, Model, Branch, Worktree,
Status and Actions. Title SHALL be the widest column and SHALL wrap to at most two lines. A session's
ID, start time and CLI version SHALL be shown in the session card, not in the list. It SHALL default
to newest last-updated first. The user SHALL be able to
search by text contained in the session ID, last message, or first prompt (case-insensitive, matched
literally), filter by one or more projects, versions, branches, and worktrees, and sort by any column in either
direction, with sessions that have no value for the sort column placed last in both directions.
Filters SHALL combine, so a session must satisfy all of them. The list SHALL be delivered in pages,
with a control to load more, so a large history does not have to be transferred at once. A session
that is also live SHALL be marked as live. Missing values SHALL be shown as `--`.

A session's worktree SHALL be the name of the Claude Code worktree it ran in, and SHALL be shown as
`--` for a session that did not run in one. The Worktree filter SHALL offer only worktree names that
at least one session has. A session in a worktree SHALL keep its own git branch in the Branch column.

A session's cost SHALL be either an exact figure Claude Code itself reported for that session or,
when no such figure is available, a best-effort estimate computed from the session's own
recognized-model usage, including the usage of its subagents. An estimated cost SHALL be marked with
an asterisk and a tooltip explaining that it is a best-effort figure covering only models this app
recognizes, across the session's main thread and its subagents. When this app's own scan found a specific model it
doesn't recognize, the tooltip SHALL name it (or them, when more than one); otherwise it SHALL explain
whether Claude Code itself flagged the session's own cost as unpriced, or has not yet reported a final
cost for the session at all (still running, or from a build too old to report one). An exact cost
SHALL be shown with no such mark.

#### Scenario: Columns
- **WHEN** the All list is shown
- **THEN** its columns are Project, Title, Updated, Messages, Cost, Context, Model, Branch, Worktree, Status and Actions, and it has no Session ID, Started or CLI version column

#### Scenario: Search matches literally
- **WHEN** the user searches for `a.b`
- **THEN** only sessions containing the literal text `a.b` match, not sessions containing `axb`

#### Scenario: Filters combine
- **WHEN** the user selects project A and branch main
- **THEN** only sessions in project A on branch main are listed

#### Scenario: Filter by worktree
- **WHEN** the user selects the worktree `add-wiki-docs`
- **THEN** only sessions that ran in that worktree are listed, each still showing its own branch

#### Scenario: Session outside a worktree
- **WHEN** a session did not run in a Claude Code worktree
- **THEN** its Worktree column shows `--` and it is not matched by any worktree selection

#### Scenario: Missing values sort last
- **WHEN** the user sorts by Context in either direction
- **THEN** sessions with no context value appear after all sessions that have one

#### Scenario: Load more
- **WHEN** more sessions match than one page holds
- **THEN** a page is shown with the total match count and a control that loads the next page

#### Scenario: No matches
- **WHEN** the search and filters match nothing
- **THEN** the list says no sessions match the current filters

#### Scenario: Pruned session still listed
- **WHEN** a session's transcript file has been pruned from disk but a row for it is preserved in
  the transcript-history durable store
- **THEN** the session still appears in the All list using its preserved summary values

#### Scenario: Estimated cost is marked
- **WHEN** a session's cost column shows a best-effort estimate rather than an exact,
  Claude-Code-reported figure
- **THEN** the amount is marked with an asterisk and a tooltip explains what the estimate excludes

#### Scenario: Estimated cost names an unrecognized model
- **WHEN** a session's cost is estimated because this app's own scan found a model its pricing table
  doesn't recognize
- **THEN** the tooltip names that model

#### Scenario: Estimated cost with no named model explains why
- **WHEN** a session's cost is estimated and this app's own scan found no unrecognized model
- **THEN** the tooltip explains whether Claude Code itself flagged the session's cost as unpriced, or
  has not yet reported a final cost for it

#### Scenario: Exact cost is unmarked
- **WHEN** a session's cost column shows Claude Code's own reported cost
- **THEN** the amount is shown with no asterisk

#### Scenario: Estimated cost includes subagents
- **WHEN** a session has no exact cost and has subagents with priced usage
- **THEN** its estimated cost includes those subagents' estimated costs

### Requirement: Session detail is available from either list
Selecting a session in the All list SHALL open a session card for it. The card SHALL show:

- the title;
- the first prompt and the last message from Claude, each cut to at most three lines with an ellipsis, with the full text in a tooltip;
- the session ID, the start time and the CLI version;
- stats grouped as When (start and last-updated times), Size (message count, context size and average tokens per message) and Cost;
- the token and cache history;
- the "what filled the context" breakdown defined by the live-context-gauge capability;
- a Helpers section listing the session's subagents and child sessions as defined by the session-lineage capability, each with its type or title, model and cost, folded by default.

When the session has child sessions, the Cost group's headline figure SHALL be the total with
children, with the session's own cost beside it. A child session's card SHALL show a "Started by"
link to its parent. The card's
cost SHALL follow the same exact-vs-estimate marking as the All list's cost column: an estimate SHALL
be marked with an asterisk and a tooltip explaining what it excludes, and an exact figure SHALL carry
no such mark. If the session's conversation record can't be read, it SHALL say so rather than showing
an empty view. While it is open on a session that is also live, it SHALL update in place as the Live
list refreshes without closing or losing its scroll position. Selecting a session in the **Live
list** instead opens the control view defined by the remote-session-control capability, not this
session card.

#### Scenario: Open from Live
- **WHEN** the user selects a row in the Live list
- **THEN** the control view defined by the remote-session-control capability opens, not this session
  card

#### Scenario: Open from All
- **WHEN** the user selects a session in the All list
- **THEN** the session card opens with the first prompt, the last message and the grouped stats above the token history

#### Scenario: Long first prompt is truncated
- **WHEN** the session's first prompt runs longer than three lines
- **THEN** the card shows three lines ending in an ellipsis, and the tooltip shows the full prompt

#### Scenario: Recap marks an estimated cost
- **WHEN** the card's cost is a best-effort estimate rather than an exact, Claude-Code-reported
  figure
- **THEN** the amount is marked with an asterisk and a tooltip explains what the estimate excludes

#### Scenario: Total with children is the headline
- **WHEN** the user opens the card of a session that has child sessions
- **THEN** the Cost group shows the total with children as its headline and the session's own cost beside it

#### Scenario: Helpers start folded
- **WHEN** the user opens the card of a session that started two subagents and one child session
- **THEN** the Helpers section is folded, and unfolding it lists the two subagents and the child session, each with its cost

#### Scenario: Started by link
- **WHEN** the user opens the card of a child session
- **THEN** the card shows a "Started by" link, and selecting it opens the parent's card

#### Scenario: Unreadable record
- **WHEN** the selected session's conversation record can't be read
- **THEN** the session card says it couldn't read the transcript

#### Scenario: Stays open while live
- **WHEN** the session card is open on a session (opened from the All list) that is also live, and the
  Live list refreshes
- **THEN** the card stays open, its scroll position is kept, and its numbers update

### Requirement: Sessions can be deleted, but not live ones
From the session card of an All-list session, the user SHALL be able to delete that session's
transcript, together with its subagent transcripts and other files Claude Code keeps in the session's
own folder, after an explicit confirmation step that says the action cannot be undone. After deletion
the session SHALL disappear from the All list without a manual refresh. A session that is currently
live SHALL NOT be deletable: the delete control SHALL be replaced by a note saying so, and the server
SHALL refuse a delete request for a live session even if it is made directly. On a device that isn't
the machine running the app, the delete control SHALL NOT be shown at all, since only a local request
can ever delete, and the server SHALL refuse a delete request from such a device even if it is made
directly.

#### Scenario: Confirmed delete
- **WHEN** the user chooses delete on a non-live session and confirms
- **THEN** the transcript is removed from disk and the session no longer appears in the All list

#### Scenario: Delete removes subagent files
- **WHEN** the user deletes a session that started subagents and child sessions, and confirms
- **THEN** the session's subagent transcripts are removed from disk too, and its child sessions are
  kept and shown as orphans in top-level rows

#### Scenario: Cancelled delete
- **WHEN** the user chooses delete and then cancels
- **THEN** nothing is deleted

#### Scenario: Live session
- **WHEN** the user opens the session card of a session that is also live
- **THEN** there is no delete control and a note says a live session can't be deleted

#### Scenario: Direct request for a live session
- **WHEN** a delete request is made for a live session's ID without going through the UI
- **THEN** the server refuses it and the transcript is left in place

#### Scenario: Remote device sees no delete control
- **WHEN** the session card is open on a device that isn't the machine running the app
- **THEN** there is no delete control, whether or not the session is live

### Requirement: Projects page lists and deletes projects
The Projects page SHALL list every project Claude Code has been run or trusted in, with its name,
path, trust status, last session ID, CLI version, last cost, last start time, lines added and
removed, and MCP servers. Selecting a project in the list SHALL show its charts (see "Selecting a
project shows charts for that project") and SHALL NOT delete or begin deleting anything. The selected
project's panel SHALL offer a "Delete project" control; activating it SHALL open a confirmation
modal that names the project path and says the action cannot be undone, with a control to confirm
and a control to cancel. Deleting SHALL remove the project's entry from Claude Code's configuration
and the project's stored session transcripts, including the transcripts of sessions that ran in the
project's Claude Code worktrees, and the project and its sessions SHALL no longer appear
in the app afterwards; when the deleted project was the selected one, the selection SHALL be cleared.
While a delete is in progress the modal SHALL NOT be dismissible, and if the delete fails the modal
SHALL stay open and show the error. On a device that isn't the machine running the app, the delete
control SHALL NOT be shown, since only a local request can ever delete a project.

#### Scenario: Selecting a row does not delete
- **WHEN** the user selects a project row
- **THEN** its charts are shown and no confirmation or delete action is started

#### Scenario: Confirmed project delete
- **WHEN** the user activates "Delete project" for the selected project and confirms in the modal
- **THEN** its configuration entry and stored transcripts are removed, the modal closes, the
  selection is cleared, and it no longer appears on the Projects page or in the All sessions list

#### Scenario: Worktree sessions are deleted with their project
- **WHEN** the user confirms deleting a project that has sessions recorded in its worktrees
- **THEN** those sessions' transcripts are removed too, and none of them remains in the All sessions
  list

#### Scenario: Confirmation names the project
- **WHEN** the user activates "Delete project"
- **THEN** a modal opens showing that project's path and stating the action cannot be undone

#### Scenario: Cancelled delete
- **WHEN** the confirmation modal is open and the user cancels or dismisses it
- **THEN** nothing is deleted and the project stays selected

#### Scenario: Delete in progress
- **WHEN** a confirmed delete is still in progress
- **THEN** the modal's controls are disabled and it can't be dismissed until the request finishes

#### Scenario: Delete fails
- **WHEN** the server refuses or fails the delete
- **THEN** the modal stays open and shows the error, and the project is left in place

#### Scenario: No projects
- **WHEN** Claude Code has no projects recorded
- **THEN** the page says no projects were found

#### Scenario: Remote device sees no delete control
- **WHEN** the Projects page is open on a device that isn't the machine running the app
- **THEN** there is no delete control for any project, though selecting a project still shows its
  charts

### Requirement: Selecting a project shows charts for that project
On the Projects page, selecting a project SHALL show, under the list, charts covering that project's
sessions only: a chart of session counts by work stream, a chart of messages and cost by work stream,
and a chart of activity by hour of day. The selection SHALL be reflected in the address so that
reloading or sharing the link reopens the same project's charts, and selecting a different project
SHALL replace the charts. A session SHALL belong to a project by the folder Claude Code files its
transcript under, not by the project's display name, so two projects whose folders share a name are
never combined. A session that ran in one of the project's Claude Code worktrees SHALL also belong to
that project, although Claude Code files its transcript under a different folder.

A work stream SHALL be the worktree a session ran in, labelled `wt <name>`, or, for a session that
did not run in a worktree, its git branch. A session in a worktree SHALL be counted under its
worktree for its whole run, even if it switched branches inside it, and a worktree label SHALL never
be merged with a branch of the same name.

The charts SHALL offer the same time ranges as the Overview page (All time, Today, Yesterday, Past
week, Past month, Past quarter, and Past year), defaulting to All time, and SHALL place sessions in a
range by the same rules. The range SHALL reset to All time when a different project is selected.
Every chart in the panel SHALL reflect only the selected project and range.

The work-stream charts SHALL show the seven work streams with the most sessions individually and fold
every other work stream into a single "Other" entry, SHALL give a work stream the same color in both
charts, and SHALL show a session that has neither a worktree nor a recorded branch as "(no branch)".
A session outside a worktree SHALL be counted under the branch recorded last in its transcript. The
messages-and-cost chart SHALL follow the same rule as the
Overview bar charts: each measure as a percentage of its own peak on one shared axis, with a caption
saying so. The hourly chart SHALL follow the Overview hourly chart, but for the selected project's
sessions only, with worktree sessions combined in it rather than split out.

The panel's summary figures SHALL show how many distinct branches and how many distinct worktrees the
selected project's sessions in the selected range cover.

#### Scenario: Selecting a project
- **WHEN** the user selects a project on the Projects page
- **THEN** a sessions-by-work-stream chart, a messages-and-cost-by-work-stream chart, and an
  activity-by-hour chart for that project are shown under the list, with the time range set to All time

#### Scenario: Only that project's sessions
- **WHEN** project A has two sessions and project B has five
- **THEN** with project A selected, the charts account for those two sessions and none of B's

#### Scenario: Same-named folders are not merged
- **WHEN** two projects at different paths both have the folder name `app`
- **THEN** selecting one shows only the sessions filed under that project's own folder

#### Scenario: Worktree sessions appear under their project
- **WHEN** project A has three sessions on its own folder and two sessions that ran in its worktree
  `fix-login`
- **THEN** with project A selected, the charts account for all five sessions, the two worktree
  sessions as the work stream `wt fix-login`

#### Scenario: Worktree supersedes branch
- **WHEN** a session in the worktree `fix-login` recorded the branch `worktree-fix-login`, and
  another session in the main tree recorded the branch `main`
- **THEN** the first is counted under `wt fix-login` and the second under `main`; the first is not
  counted under any branch

#### Scenario: Switching branches inside a worktree
- **WHEN** a session in the worktree `fix-login` switches to the branch `feat/x` and back
- **THEN** it is still counted under `wt fix-login`

#### Scenario: Worktree label does not collide with a branch
- **WHEN** a project has a branch named `fix-login` and a worktree named `fix-login`
- **THEN** the charts show them as two entries, `fix-login` and `wt fix-login`

#### Scenario: Time range applies to every chart
- **WHEN** the user changes the time range with a project selected
- **THEN** all three charts update to the same range

#### Scenario: Range resets on a new project
- **WHEN** the user has Past week selected and then selects a different project
- **THEN** the range returns to All time

#### Scenario: Selection survives a reload
- **WHEN** a project is selected and the user reloads the browser
- **THEN** the same project is selected and its charts are shown again

#### Scenario: Tail of branches is folded
- **WHEN** the selected project's sessions span ten branches and none ran in a worktree
- **THEN** the work-stream charts show the seven with the most sessions plus one "Other" entry
  covering the remaining three

#### Scenario: Tail of work streams is folded
- **WHEN** the selected project's sessions span ten work streams, branches and worktrees together
- **THEN** the work-stream charts show the seven with the most sessions plus one "Other" entry
  covering the remaining three

#### Scenario: Session with no branch
- **WHEN** a session in the selected project has no worktree and no recorded branch
- **THEN** it is counted under "(no branch)"

#### Scenario: Summary counts branches and worktrees
- **WHEN** the selected range covers sessions on two branches and in three worktrees
- **THEN** the summary figures show 2 branches and 3 worktrees

#### Scenario: Empty range
- **WHEN** the selected project has no session in the selected range
- **THEN** the panel says no sessions were found for that range instead of showing empty charts

### Requirement: Data refresh is manual and automatic
The app SHALL provide a single refresh control, present on every page, that rescans Claude Code's files, re-reads each project's open issue and pull request counts, and updates all pages, and SHALL show when the data was last refreshed. The control SHALL show it is working until the rescan and the count re-read have finished, and a count that cannot be read SHALL NOT make the refresh fail. It SHALL also rescan automatically every 10 minutes for as long as the server runs, whether or not any browser is connected. The Live list is not affected by this cycle and continues to read the live registry directly.

#### Scenario: Manual refresh
- **WHEN** the user activates the refresh control
- **THEN** all pages show data from a fresh scan and the last-refreshed time is updated

#### Scenario: Manual refresh updates issue and PR counts
- **WHEN** the user activates the refresh control while the Projects page is open and a project's open issue count has changed on its host since the page loaded
- **THEN** the control shows it is working until the counts have been read again, and the project's row then shows the new count

#### Scenario: Counts cannot be read during a refresh
- **WHEN** the user activates the refresh control and the GitHub CLI is missing, signed out, offline or rate-limited
- **THEN** the session data is still refreshed, the last-refreshed time is updated, the control does not report a failure, and the affected Issues and PRs cells show `--`

#### Scenario: Refresh from a page that does not show counts
- **WHEN** the user activates the refresh control on a page other than Projects
- **THEN** the control finishes once the rescan has finished, and the counts are read fresh the next time the Projects page is opened

#### Scenario: Automatic refresh
- **WHEN** 10 minutes have passed since the last scan
- **THEN** the data is rescanned without user action

### Requirement: Theme is chosen per device
The app SHALL support a light and a dark theme, SHALL default to the device's own light or dark preference, and SHALL offer a toggle to override it. The choice SHALL apply only to the device that made it and be remembered by that device's browser. Charts SHALL follow the active theme.

#### Scenario: Follows the device
- **WHEN** a device with no saved choice opens the app while its system is set to dark
- **THEN** the dark theme is shown

#### Scenario: Devices are independent
- **WHEN** the user switches to the light theme on a laptop while a phone has the app open in dark
- **THEN** the phone stays dark

### Requirement: Server problems are shown, not hidden
When the app can't reach the server, or the server reports an error, the affected view SHALL keep showing its last data (if any) and SHALL show that the data may be out of date, with a way to retry. Polling SHALL resume by itself once the server is reachable again.

#### Scenario: Server goes away
- **WHEN** the server stops while the Live list is open
- **THEN** the list keeps its last rows, shows that it can't reach the server, and recovers on its own when the server is back

### Requirement: The Remote mode switch is shown only on the machine running the app
The Live list SHALL show Remote mode, its state (off, starting, ready, or failed with a reason), and
when ready how long until it turns itself off. On the machine running the app it SHALL be a switch
the user can flip, with a button next to it that opens the sign-in code in a modal; the button SHALL
be usable only while Remote mode is ready. The modal SHALL show the scannable code and, under it, the
gateway's address without the token. When the machine has more than one kind of address (Tailscale
and LAN) the modal SHALL also offer a choice between them, with Tailscale selected first, and
choosing one SHALL change the code and the address shown; with only one kind it SHALL show no
choice. While Remote mode is starting the switch SHALL show that it is
working and SHALL NOT report it as on. On any other device it SHALL be read-only text with no switch
and no code button, since only a local request can change Remote mode or see the code.

#### Scenario: Switch on this machine
- **WHEN** the Live list is open on the machine running the app
- **THEN** a Remote mode switch is shown and flipping it turns Remote mode on or off

#### Scenario: Starting
- **WHEN** the user turns Remote mode on and the gateway is still coming up
- **THEN** the switch shows that it is starting, and the code button is disabled

#### Scenario: Show the code
- **WHEN** Remote mode is ready and the user selects the code button
- **THEN** a modal shows the scannable code with the gateway's address under it, and the address
  does not contain the token

#### Scenario: Tailscale selected first
- **WHEN** the modal opens on a machine with both a Tailscale and a LAN address
- **THEN** the Tailscale choice is selected and the code and address shown are the Tailscale ones

#### Scenario: Switch to the LAN address
- **WHEN** the user chooses LAN in the modal
- **THEN** the code and the address under it change to the LAN ones, and neither contains a stale
  Tailscale address

#### Scenario: One kind of address
- **WHEN** the machine has only a LAN address (or only a Tailscale one)
- **THEN** the modal shows its code with no choice control

#### Scenario: Failure is explained
- **WHEN** Remote mode could not start
- **THEN** the switch is off and the reason is shown

#### Scenario: Read-only on another device
- **WHEN** the Live list is open on a device that isn't the machine running the app
- **THEN** Remote mode's state is shown as text, with no control to change it and no way to show the
  code

### Requirement: The Live session panel has an auto-approve switch
The Live session panel (control view) SHALL show an auto-approve switch beside the session's title
that turns auto-approve on or off for that session, and SHALL show the most recent automatically
approved prompt. The switch SHALL be shown only on the machine running the app and only once the app
reports that a prompt has been relayed since it started. A device other than the machine running the
app SHALL see the state but no switch.

#### Scenario: Switch on the PC
- **WHEN** a prompt has been relayed since the app started and the user opens a live session's panel on
  the machine running the app
- **THEN** the panel shows the auto-approve switch beside the title, and flipping it changes the
  session's auto-approve

#### Scenario: Other device
- **WHEN** the panel is opened from another device
- **THEN** it shows whether auto-approve is on but offers no switch

#### Scenario: Hook not seen yet
- **WHEN** no prompt has been relayed since the app started
- **THEN** the panel shows no auto-approve switch

### Requirement: The Live sessions list shows which sessions auto-approve
The Live sessions list, and no other list, SHALL have an "Auto-approve" column that marks each session
whose auto-approve is on. The column SHALL be shown only once the app reports that a prompt has been
relayed since it started.

#### Scenario: Marked rows
- **WHEN** auto-approve is on for a live session
- **THEN** its row in the Live list is marked in the Auto-approve column, and rows with it off are not

#### Scenario: Column hidden before the hook is seen
- **WHEN** no prompt has been relayed since the app started
- **THEN** the Live list shows no Auto-approve column

#### Scenario: Other lists
- **WHEN** the All sessions list is shown
- **THEN** it has no Auto-approve column

### Requirement: The Live list shows only running sessions, once each
The Live sessions list SHALL show a registered session only while its process is still running, checked on every refresh, so a session that ended leaves the list within one refresh even when Claude Code left its registry file behind. When more than one registered process reports the same session ID, the list SHALL show one row for that session, taken from the most recently updated process. The list SHALL NOT show a spare worker, which is an empty process the Claude Code background service keeps ready and which holds no conversation.

#### Scenario: Session ends and leaves its file behind
- **WHEN** a session's process has stopped but its registry file still exists
- **THEN** the Live list does not show that session

#### Scenario: One conversation open in two processes
- **WHEN** two running processes report the same session ID, for example an old window still open after the conversation was resumed in a new one
- **THEN** the Live list shows one row for that session, with the status, update time and process ID of the process updated most recently

#### Scenario: Spare worker
- **WHEN** the registry holds a spare worker
- **THEN** the Live list does not show it

### Requirement: Background sessions are marked in the Live list
The Live sessions list SHALL mark a background session, one run by the Claude Code background service with no terminal window, with a small "bg" pill beside the project name, on a table row and on a card alike. A session of any other kind SHALL carry no pill. The pill SHALL carry the hover text "Background session, no window".

#### Scenario: Background session
- **WHEN** a live session's kind is background
- **THEN** its row, or its card on a narrow screen, shows a "bg" pill beside the project name

#### Scenario: Interactive session
- **WHEN** a live session's kind is interactive
- **THEN** its row shows no pill

#### Scenario: Background session ends
- **WHEN** a background session ends
- **THEN** it leaves the Live list as any other ended session does

### Requirement: Each live session appears once in the Live list
The Live list SHALL show one row per session id, even when more than one Claude Code process runs that session. The row SHALL show the data of the most recently updated process, and its Process ID column SHALL list every process id that runs the session. Re-sorting or refreshing the list SHALL never add rows for a session already shown.

#### Scenario: Two processes run one session
- **WHEN** two Claude Code processes are registered with the same session id
- **THEN** the Live list shows one row for that session, and its Process ID column lists both process ids

#### Scenario: The newer process's data is shown
- **WHEN** two processes run the same session and one was updated more recently
- **THEN** the row's status, title and updated time come from the more recently updated process

#### Scenario: Answering a prompt does not duplicate rows
- **WHEN** the user answers a prompt for a session that two processes run, and the list refreshes and re-sorts
- **THEN** the Live list still shows exactly one row for that session

#### Scenario: A repeated session id from the server is shown once
- **WHEN** the Live response holds two items with the same session id
- **THEN** the page shows one row for that session id

### Requirement: Scratch sessions count toward their repo's project
A scratch session (one that started in a configured scratch folder, see the dashboard-settings
capability) SHALL be counted under the project of the repo that holds the scratch folder on every
page: Overview figures and charts, Projects charts, both session lists and the Live list. It SHALL
never appear as a project of its own.

#### Scenario: Overview project count
- **WHEN** a repo `eval` has two ordinary sessions and three scratch sessions in
  `eval/.scratch/orders-api`, `eval/.scratch/smoke` and `eval/.scratch/probe-01`
- **THEN** the Overview counts one project, `eval`, with five sessions

#### Scenario: Live session shows its repo
- **WHEN** a session started in `C:/repos/eval/.scratch/smoke` is running
- **THEN** the Live list shows its project as `eval`

### Requirement: A scratch session is its own work stream on the project's charts
On a project's own charts, a scratch session SHALL be grouped under the work stream
`scratch <name>`, where `<name>` is its scratch run. That label SHALL never be merged with a
worktree (`wt <name>`) or a git branch of the same name, and SHALL take precedence over the
session's git branch.

#### Scenario: Scratch run label
- **WHEN** the project `eval` is selected and four of its sessions ran in `eval/.scratch/orders-api`
- **THEN** its work-stream charts show a `scratch orders-api` entry with four sessions

#### Scenario: Same name as a branch
- **WHEN** a project has sessions on the branch `smoke` and sessions in the scratch run `smoke`
- **THEN** the charts show `smoke` and `scratch smoke` as two separate entries

### Requirement: Scratch sessions belong to the project for listing and delete
A Claude Code project entry whose path lies in a scratch folder SHALL NOT be listed on the Projects
page. Selecting a project SHALL include its scratch sessions in its charts, and deleting a project
SHALL also delete its scratch sessions' stored transcripts, which SHALL no longer appear afterwards.

#### Scenario: Scratch path is not a project
- **WHEN** Claude Code's configuration has an entry for `C:/repos/eval/.scratch/smoke`
- **THEN** the Projects page does not list it

#### Scenario: Delete removes scratch sessions
- **WHEN** the user deletes the project `C:/repos/eval`, which has sessions in
  `eval/.scratch/orders-api`
- **THEN** those sessions' transcripts are deleted with the project and no longer appear in any list

### Requirement: Sessions can be expanded to show their helpers
In the All list, a session that started subagents or child sessions SHALL show a control that expands it. Expanded, it SHALL show its helpers as rows in the same table, beneath it: each helper's type or title in the Title column, its cost in the Cost column, its model in the Model column and its start time in the Updated column. Subagent costs SHALL be marked as estimates. A session's own row SHALL always show the session's own cost, never a sum with its children.

#### Scenario: Expand a session
- **WHEN** the user expands a session that started two subagents and one child session
- **THEN** the two subagents and the child session are shown as rows beneath it, each with its cost under Cost, its model under Model and its start time under Updated

#### Scenario: Session with no helpers
- **WHEN** a session started no subagents and no child sessions
- **THEN** it shows no expand control

### Requirement: Only child sessions fold
Nested subagents (subagents started by another subagent) SHALL always be shown beneath the subagent that started them once the session is expanded, with no further control. A child session that has helpers SHALL show its own expand control.

#### Scenario: Nested subagent shows without a second expand
- **GIVEN** a session whose subagent `mock-agent-a` started subagent `mock-agent-b`
- **WHEN** the user expands the session
- **THEN** `mock-agent-b` is shown beneath `mock-agent-a` with no further expand control

#### Scenario: Expand a child
- **WHEN** the user expands a child session that started its own subagent
- **THEN** that subagent is shown beneath the child

### Requirement: An expanded session shows its total with children
An expanded session that has child sessions SHALL show a "Total with children" row that adds its child sessions' costs, at every depth, to its own cost. Its subagents SHALL NOT be added again, because its own cost already includes them. A session with subagents but no child sessions SHALL show no total row, because the total would equal its own cost. Overview figures SHALL keep counting every session once.

#### Scenario: Total with a child
- **GIVEN** a session with a cost of $2.00, including its subagents, and one child session costing $0.40
- **WHEN** the user expands it
- **THEN** a "Total with children" row shows $2.40

#### Scenario: Subagents only, no total row
- **WHEN** the user expands a session that started subagents but no child sessions
- **THEN** no "Total with children" row is shown

#### Scenario: Overview not double counted
- **GIVEN** the same session and child
- **WHEN** the Overview's total cost covers both
- **THEN** it counts $2.40, not $2.80

### Requirement: Child sessions are listed only under their parent
A child session SHALL NOT have a top-level row in the All list. It SHALL appear only beneath its parent when the parent is expanded. A child whose parent is in neither the snapshot nor the durable store, for example because the parent was deleted, is an orphan and SHALL be shown as a top-level row. The list's total match count and paging SHALL count only top-level rows.

#### Scenario: Child has no top-level row
- **WHEN** the All list shows a page that would otherwise include a child session
- **THEN** the child is not shown as its own row and appears only beneath its parent

#### Scenario: Orphaned child is top-level
- **WHEN** a child session's parent has been deleted
- **THEN** the child is shown as a top-level row

### Requirement: Manage Sessions has a shared header and three views
The Manage Sessions page SHALL show a header with its title and a view switch: All sessions, Timeline and Issues, the last with the number of open flagged issues. The chosen view SHALL be kept in the URL, and All sessions SHALL be the default. Timeline and Issues SHALL show their own panel under the same header and filters.

#### Scenario: Switch view
- **WHEN** the user chooses Timeline
- **THEN** the Timeline panel shows under the header and the URL names the view

#### Scenario: Open on a view
- **WHEN** the page opens with the Issues view in its URL
- **THEN** the Issues panel shows

### Requirement: Manage Sessions has one collapsed Filters bar
Every view SHALL show a Filters bar that starts collapsed: a Filters button with the number of filters set, a one-line summary of them, and Clear while any is set. The panel SHALL hold Range (past day, week, month or chosen months, on Timeline and Issues only), Project and Flagged only. Status SHALL NOT be in the panel: it is the row described in "One Status filter row beside the Filters bar". Group by (Time or Project) SHALL stay visible beside the bar on the Timeline while the panel is closed. The filters SHALL be kept in the URL and shared by the views, and Clear SHALL reset them, Status included, without changing the view or Group by. Chosen months SHALL replace the range. The Issues view's panel SHALL hold only Range and Project. A chosen Status SHALL count as a filter in the badge, SHALL be named in the summary ("All statuses" when none is chosen) and SHALL make Clear appear, on every view that has the Status row; the Issues view, which has its own chips, SHALL leave it out.

#### Scenario: Summary and count
- **WHEN** the user picks Past day and Flagged only
- **THEN** the summary names them ("Past day · All projects · All statuses · Flagged only"), the button shows 2, and Clear is shown

#### Scenario: Status counts as a filter
- **WHEN** the user chooses Ended and Flagged only on the Timeline
- **THEN** the summary reads "Past week · All projects · Ended · Flagged only", the button shows 2, and Clear is shown even when only Status is set

#### Scenario: Clear
- **WHEN** the user presses Clear
- **THEN** every filter returns to its default and Group by is unchanged

#### Scenario: Filters follow the view
- **WHEN** the user sets Status to Ongoing and switches view
- **THEN** the other view shows the same Status

### Requirement: The All sessions list shows each session's status
Each row of the All sessions list SHALL show its typed session status as a badge, and the list SHALL apply the Project, Status and Flagged only filters through the API. An ended session's row SHALL show the Ended badge; only a row with no readable status SHALL show no badge.

#### Scenario: Working row
- **WHEN** a listed session is working and quiet for 32 minutes
- **THEN** its row shows the Working badge and the Quiet warning

#### Scenario: Ended row
- **WHEN** a listed session has ended
- **THEN** its row shows the Ended badge

#### Scenario: Status filter
- **WHEN** the user chooses Ongoing
- **THEN** the list asks the API for status `ongoing` and shows only those rows

#### Scenario: Ended filter
- **WHEN** the user chooses Ended
- **THEN** the list asks the API for status `ended`

### Requirement: The Timeline view lists session cards in bands
The Timeline view SHALL list the sessions that `GET /api/timeline` returns for the shared filters as cards, newest activity first. Cards of sessions that are not Ended or Handed over SHALL be in a Now band. Ended and Handed over cards updated since the user last looked SHALL be in a Since you left band, under a marker that names that time. All other cards SHALL be in a band per day. A summary strip SHALL show six tiles with the number of sessions per status, in this order: Working, Working in background, Needs you, Your turn, Ended, Handed over, unaffected by the Status filter. Working and Working in background SHALL say "right now", Needs you and Your turn SHALL say since when the oldest such session has waited, and Ended and Handed over SHALL say "in this range". Each band SHALL carry a short line (Now: "working right now"; Since you left: "changed while you were away"; an earlier day: "seen before").

#### Scenario: Bands
- **WHEN** one session is working, one ended after the user's last visit and one ended the day before
- **THEN** the cards are in Now, Since you left and Yesterday

#### Scenario: Nothing since you left
- **WHEN** a last visit is remembered and no card is newer
- **THEN** the Since you left band says nothing new happened since that time

### Requirement: A Timeline card shows what a session is doing and why
Each card SHALL show the title, the status with its Quiet warning, project and branch, why it started (the first prompt), the latest checkpoint or a promise of the first one, a link to the session detail card, and a Show checkpoints control that lists the checkpoint history oldest first. A handed-over card SHALL show a link that opens the handover text. A failed checkpoint SHALL be shown as a notice on the card.

#### Scenario: Show checkpoints
- **WHEN** the user presses Show checkpoints on a card with checkpoints
- **THEN** the history shows with the start first and the latest checkpoint marked, and the control reads Hide checkpoints

#### Scenario: No summary yet
- **WHEN** a working session has no checkpoint
- **THEN** the card says there is nothing to report yet and when the first summary is due

#### Scenario: Open the session card
- **WHEN** the user presses Open session card
- **THEN** the session detail dialog opens for that session

### Requirement: The Timeline explains an empty list
When no session exists the Timeline SHALL explain that it fills as sessions run. When the filters match nothing it SHALL name the filters that are on and offer Clear filters.

#### Scenario: No results
- **WHEN** the filters are Completed and Flagged only and nothing matches
- **THEN** a message names both and Clear filters resets them

### Requirement: Group by Project shows the progress report
With Group by set to Project, the Timeline view SHALL show the progress report for the shared filters: a heading with the range, a section per project listing completed tasks (time, title linking to the session card, why, outcome) and a Still going list. Copy as text SHALL copy the Markdown that `GET /api/progress-report` returns and show a preview of it.

#### Scenario: Copy as text
- **WHEN** the user presses Copy as text
- **THEN** the clipboard holds the API's Markdown unchanged and a preview of it shows

#### Scenario: No completed tasks
- **WHEN** the range holds no completed task
- **THEN** each project says so, offers the next wider range, and Copy as text is disabled with the reason

### Requirement: An Ended card shows its outcome
The Result row of an Ended Timeline card SHALL show the session branch's pull request and its state when one is found.

#### Scenario: Merged pull request
- **WHEN** the branch has a merged pull request
- **THEN** the Result row names it

### Requirement: Flag an issue from a Timeline card
The flag button on a Timeline card SHALL open a dialog with a Tag (Issue found or Bookmark), a note, the session point it links to and a Next step of Start a new session, Write an issue or Just bookmark. The primary button SHALL be disabled until a step is chosen and then read Start session, Create issue or Save bookmark. Cancel SHALL keep no flag.

#### Scenario: Nothing chosen
- **WHEN** the dialog opens
- **THEN** the primary button is disabled and says to choose a next step

#### Scenario: Start a new session
- **WHEN** the user chooses Start a new session, picks a repo and worktree and presses Start session
- **THEN** the flag is saved, a session starts with the shown prompt as its first message, and the dialog says it started

#### Scenario: Write an issue
- **WHEN** the user chooses Write an issue and presses Create issue
- **THEN** the flag is saved, an issue is created in the chosen repo with the shown title and body, and the dialog names the issue

### Requirement: One Status filter row beside the Filters bar
The All sessions, Timeline and Progress report views SHALL show one Status row, always visible beside the Filters bar (not inside its panel), with the options All, Ongoing, Handed over and Ended, each with the number of sessions it holds. The counts SHALL follow the other filters and ignore the Status choice. The choice SHALL be kept in the URL and shared by the three views. The Live list and the widget SHALL have no Status row.

#### Scenario: Row is always visible
- **WHEN** the Filters panel is closed
- **THEN** the Status row is still shown beside the bar

#### Scenario: Counts
- **WHEN** the project filter leaves 16 sessions, of which 9 are Working, Needs you or Your turn
- **THEN** All shows 16, Ongoing shows 9, and the counts do not change when Ended is chosen

#### Scenario: Shared between views
- **WHEN** the user chooses Handed over and switches from the Timeline to the All sessions list
- **THEN** the list shows only Handed over sessions

### Requirement: Issue status chips
The Issues view SHALL show a Status row of chips instead of the session Status row: All, Open, Handed over, Resumed, Filed as issue and Resolved, each with its count. All SHALL count every issue including resolved ones. The Resumed and Handed over chips SHALL list handover issues only. The chip choice SHALL replace the Open/All switch, and Open SHALL no longer hide issues by itself. Below the list a legend SHALL explain the five statuses. "In a session" SHALL not appear anywhere.

#### Scenario: Counts
- **WHEN** the list holds 3 open, 1 handed over, 1 resumed, 2 filed and 4 resolved issues
- **THEN** All shows 11 and each chip shows its own number

#### Scenario: Legend
- **WHEN** the user opens the Issues view
- **THEN** the legend lists Open, Handed over, Resumed, Filed as issue and Resolved with the meanings of the design

### Requirement: Issues view lists flagged issues
The Issues view SHALL list flagged issues under the shared Filters bar (Range and Project) and the issue status chips, with status, repo, where each was found and the sessions that carry it. Selecting one SHALL show a trace of where it was flagged and what happened since; for a handover issue the trace SHALL be the issue's events, with "Now in" while it is Resumed and "Last carrier" when it is Handed over again or Resolved. Mark resolved SHALL close an issue, and Reopen SHALL put a resolved issue back to its earlier status. The header's Issues count SHALL count issues that are not resolved. The view SHALL NOT filter issues by the status of the session they were found in.

#### Scenario: Nothing under a chip
- **WHEN** no issue is Resumed and the Resumed chip is chosen
- **THEN** the view says no issue has that status

#### Scenario: Per-issue actions
- **WHEN** an issue is not resolved
- **THEN** its row offers Write an issue (only until it is filed) and Mark resolved

#### Scenario: Reopen
- **WHEN** the user presses Reopen on a resolved issue
- **THEN** it returns to its earlier status and the trace shows Reopened

### Requirement: List rows say what they mean for resuming
In the All sessions list, the Status cell of a row SHALL say what the status means for resuming: a Working or Working in background row SHALL read "In your terminal" and "No resume command while this session is working." and offer no Copy resume command; a row whose folder is gone SHALL read "Folder no longer exists"; a copied command SHALL read "Resume command copied. Paste it in a terminal." The text SHALL be visible, not only spoken. A Handed over row SHALL offer Copy resume prompt and a Read handover link that opens the session card with the handover showing. The list footer SHALL say "Showing N of M. Child sessions are listed under the session that started them." and, when a cost is estimated, that subagent costs are always estimates and already inside their session's cost.

#### Scenario: Working row
- **WHEN** a listed session is working
- **THEN** its Status cell reads "In your terminal" and "No resume command while this session is working.", and its Actions cell has no Copy resume command

#### Scenario: Copied
- **WHEN** the user presses Copy resume command on an Ended row
- **THEN** the row's Status cell reads "Resume command copied. Paste it in a terminal."

#### Scenario: Handed over row
- **WHEN** a listed session is handed over
- **THEN** its row offers Copy resume command, Copy resume prompt and Read handover

### Requirement: The session card header shows status and flags
The session card SHALL show the session's status badge (with Quiet when it applies) and a tag "N flagged" in its header, for every session with a readable status. Its resume area SHALL show, in order, Copy resume command with the two lines it copies and the caption "Two lines go on the clipboard: cd first, then claude --resume.", then Copy resume prompt and Read handover side by side where a handover exists; while the session is working it SHALL say "No resume command while this session is working. It shows once the turn ends." Its handover issue line SHALL read "Handover issue: <title> · <status>" and, once the issue was taken up, "Resumed in <session>. Trace: handover written <day time>, resumed <time>." The delete control SHALL read "Delete session" with the caption "Deleting also removes its subagent transcripts. Child sessions it started are kept and listed on their own."

#### Scenario: Handed over card
- **WHEN** the card of a handed over session with 3 flags opens
- **THEN** the header shows the Handed over badge and "3 flagged", and the resume area offers the command, the prompt and Read handover

#### Scenario: Working card
- **WHEN** the card of a working session opens
- **THEN** it offers no resume command and says it shows once the turn ends

### Requirement: The progress report marks handed over sessions
The progress report SHALL say under its heading "Finished means Ended or Handed over. Sessions still running are listed separately." A finished line of a Handed over session SHALL show a Handed over badge and, when it has a resume issue, "Open resume issue: <title>", which opens that issue in the Issues view. Copy as text SHALL read "Copied" after it copies, and say "Copied N lines as Markdown. Preview:". With nothing finished the report SHALL say "No finished tasks in the past day" (or week, month, chosen months) and Copy as text SHALL be off with "Nothing to copy: no ended sessions in this range."

#### Scenario: Handed over line
- **WHEN** a finished session is handed over and has a resume issue
- **THEN** its line shows the badge and "Open resume issue: <title>"

### Requirement: The Timeline card words its status, result and handover
A Timeline card SHALL show "Result" (the session's own summary) for an Ended or Handed over session and "Now" otherwise, a meta line "Started <time> · working <duration>" (Working, Working in background) or "Started <time> · ran <duration>" (Ended, Handed over), a "Summary failed" chip beside the status badge while its summary could not be written, and "Resumes issue: <title>" on a session that carries a handover issue. A handed over card SHALL say "Handover written <day date time> · <file>", put Read handover next to Copy resume prompt, and show its Issue line with the issue's status ("Issue: <title> · <status>"). A working card SHALL say "No resume command while this session is working." The Months picker SHALL show one year at a time with Previous and Next year (Next off in the latest year), keep Done off until a month is ticked and say why ("Tick at least one month, then press Done. You can tick several, for example Nov and Dec."). An empty Timeline for the chosen filters SHALL name them ("No ended sessions are flagged" when Status and Flagged only are both on).

#### Scenario: Summary failed
- **WHEN** the last summary of a Your turn session failed
- **THEN** its card shows a "Summary failed" chip beside the Your turn badge, and the alert with Retry below

#### Scenario: Months picker
- **WHEN** the user opens Choose months and ticks nothing
- **THEN** Done is off and the line "Tick at least one month, then press Done." is shown

### Requirement: The session card lists messages with a flag on each
The session detail card SHALL have a Messages section listing the session's messages in order, a page at a time, each with its role, time and text, and a header tag "N flagged messages" when any are flagged. Each message SHALL have one flag button named for its message. On a pointing device the flag SHALL show while the pointer is on the message or the keyboard focus is inside it; on a touch screen it SHALL always show. A flagged message SHALL show a filled flag that stays visible, with an Issue chip when an issue exists. Pressing a filled flag SHALL open a small panel with Show issue (when an issue exists) and Remove flag. A remote device SHALL see the flags but have no way to change them.

#### Scenario: Hover shows the flag
- **WHEN** the pointer rests on an unflagged message
- **THEN** its flag button appears with the tooltip "Flag this message"

#### Scenario: Keyboard
- **WHEN** keyboard focus moves into a message
- **THEN** its flag button shows and can be pressed with the keyboard

#### Scenario: Flagged with no issue
- **WHEN** a message was flagged with Copy a prompt or Just bookmark
- **THEN** it shows a filled flag and no Issue chip

#### Scenario: Remove flag
- **WHEN** the user presses a filled flag and then Remove flag
- **THEN** the flag empties, the Issue chip goes and the issue stays

### Requirement: Flag a message dialog
The flag on a message SHALL open the Flag an issue dialog with the message's role, time, session and excerpt shown as the evidence, the Tag, "What did you notice?" and "Points to" fields, and a Next step of Copy a prompt, Write an issue or Just bookmark. The primary button SHALL be disabled until a step is chosen and then read Copy prompt, Create issue or Save bookmark. A link "Tag to an existing issue instead" SHALL lead to an issue picker. Nothing SHALL be saved before the primary button. When creating the issue fails, the dialog SHALL stay open with what was typed and say "Couldn't create the issue. The message is not flagged and nothing was saved."

#### Scenario: Bookmark
- **WHEN** the user chooses Just bookmark and presses Save bookmark
- **THEN** the dialog closes, the message shows a filled flag and no issue exists

#### Scenario: Create fails
- **WHEN** Create issue fails
- **THEN** the dialog stays open with the note and title kept and the message stays unflagged

#### Scenario: Cancel
- **WHEN** the user presses Cancel
- **THEN** no flag is kept

### Requirement: Tag to an issue picker
The Tag to an issue picker SHALL list existing issues, including Resolved ones, each with its title, status, repo and evidence count, and SHALL narrow them as the user types. Add as evidence SHALL stay disabled until an issue is chosen and SHALL carry an evidence note that starts as the flag note. With no match, or with no issues at all, the picker SHALL say so and offer Raise a new issue.

#### Scenario: Nothing chosen
- **WHEN** the picker opens
- **THEN** Add as evidence is disabled and says why

#### Scenario: No match
- **WHEN** the search matches no issue
- **THEN** the picker names the search and offers Raise a new issue and Clear search

### Requirement: Checkpoint history flags
Every row of a card's checkpoint history SHALL have a flag button at its right end. Pressing it SHALL open a box under the row for an optional note of 140 characters, with a count that turns into a message past the limit and a disabled Flag checkpoint button. A flagged row SHALL show a filled flag, "Flagged" with the time, the note, and Tag to an issue, Edit note and Remove flag. A Flagged only toggle SHALL keep only flagged rows and say how many are shown. Saving SHALL offer Tag to an issue in a toast for five seconds. Removing a flag SHALL offer Undo, and SHALL first ask for confirmation, with a red button, only when the checkpoint is evidence for an issue. A row attached to an issue SHALL read "Evidence for" with the issue, its status, Change issue and Remove from issue. A card with flagged checkpoints SHALL show a tag "N flagged".

#### Scenario: Flag with no note
- **WHEN** the user presses the flag, leaves the note empty and saves
- **THEN** the row shows as flagged with no note

#### Scenario: Unflag evidence
- **WHEN** the user removes the flag of a checkpoint that is evidence
- **THEN** a confirmation names the issue and the evidence is removed only after the user confirms

#### Scenario: Flagged only
- **WHEN** Flagged only is on and 2 of 9 rows are flagged
- **THEN** two rows show and the header says "Showing 2 of 9"

### Requirement: Evidence in the Issues view
An issue in the Issues view SHALL list its evidence, oldest first, each with the session, kind and time, who and when flagged it, the note, and Open checkpoint or Open message. Open message SHALL open the session card at that message and SHALL be disabled with the words "Session deleted" when the session is gone. An issue with none SHALL say so. Each issue row SHALL show its evidence count, for example "5 evidence items".

#### Scenario: Open message
- **WHEN** the user presses Open message on live evidence
- **THEN** the session card opens with that message in view

#### Scenario: Deleted session
- **WHEN** the evidence belongs to a deleted session
- **THEN** its text shows and Open message is disabled

### Requirement: Add a note
The Timeline SHALL have a quick note field and an Add note button, and each card and the session card SHALL have an Add note button. Enter in the quick field SHALL save a Thought, or a note of the chosen type, and a line SHALL confirm it with Add details and Undo. The full form SHALL have Type, text, optional session, optional issue, next action and remind-me (Tomorrow, Next Monday or a date). Saving an empty text, a past reminder day or an Issue note without a repo SHALL show a message under the field and save nothing, keeping the other fields. A saved note SHALL show a toast saying what was saved and Show in Timeline. A note SHALL show as a dashed card marked "Note by you" with its type and time, with its next action on a tinted bar under its text, and an Edit button on this PC. Notes SHALL sit inside the Timeline bands (Now, Since you left and the day bands), mixed with the session cards in time order, newest first; a note tied to a session in Now goes in Now, any other note newer than the last visit goes in Since you left, and the rest go in the band of their day. Notes SHALL be hidden while a Status filter or Flagged only is on. Reminders due today SHALL show once, as a Due today card at the top of the Timeline with Done, Snooze 1 hour and Snooze to tomorrow.

#### Scenario: Quick note
- **WHEN** the user types a line in the quick field and presses Enter
- **THEN** a Thought is saved, the field empties and a line offers Add details and Undo

#### Scenario: Empty Enter
- **WHEN** the user presses Enter on an empty quick note
- **THEN** nothing is saved and a message says so

#### Scenario: Due today
- **WHEN** a note's reminder day is today
- **THEN** a Due today card shows at the top until the user presses Done or Snooze

### Requirement: The Timeline card shows its flags
A Timeline card SHALL show a tag "N flagged", counting flagged checkpoints and messages, beside its status, and no longer an "issues flagged" line. A card whose latest flag has an issue SHALL show an Issue line; a card with only bookmarked or copied flags SHALL show none. The Flagged only filter SHALL keep sessions with any flag.

#### Scenario: Tag text
- **WHEN** a session has one flagged checkpoint and one bookmarked message
- **THEN** its card tag reads "2 flagged" and shows no issue line

### Requirement: A handover issue shows its states
A handover issue's view SHALL show, as the HandoverIssue board draws them: not resumed yet (Copy resume prompt, Copy resume command, Open session card, Link a live session, Mark resolved); Resumed with the carrier live (its real status, not Handed over); Resumed with the carrier ended and the resolve hint (with Write handover again); Handed over again with two Handover items; a session deleted (links and both Copy actions disabled with the reason, text kept); Resolved with Reopen and no resume actions; Resumed in the same session (the same session id, Working); and a folder gone (Copy resume command disabled with "Folder no longer exists", Copy resume prompt still on).

#### Scenario: Same session
- **WHEN** the carrier is the session that wrote the handover
- **THEN** the Now in line names that session, shows Working while its turn runs, and "For tools" shows the same session id as the handover

#### Scenario: Resolved
- **WHEN** the issue is Resolved
- **THEN** no resume action is shown and Reopen is

### Requirement: Handover evidence reads the handover
A Handover evidence item SHALL show its session, when it was written and its file name, and SHALL offer Read handover (not a link to the issue itself). On a deleted session it SHALL keep its text and Read handover SHALL be unavailable.

#### Scenario: Read handover
- **WHEN** the user presses Read handover on a Handover item of a live session
- **THEN** the handover text opens

### Requirement: The For tools panel
The handover issue view SHALL show a "For tools" panel marked proposed with the issue, its status, the current session and the events as text, a Copy as text button with the Copied pattern, and the name of the MCP tool `get_issue_trace`.

#### Scenario: Copy as text
- **WHEN** the user presses Copy as text
- **THEN** the text is copied, the button shows Copied with a check icon and an inline status, and no toast appears

### Requirement: Link a live session
Link a live session SHALL open a dialog listing the live sessions with their project and status, with Cancel and Link session. When the server answers that the session was not found the dialog SHALL say "Session not found. It may have ended or been deleted. Pick another one." with Cancel and Try again. A hand link SHALL show "Linked by hand" in the trace with a Remove link action.

#### Scenario: Not found
- **WHEN** the chosen session was deleted meanwhile
- **THEN** the dialog shows the not-found message and Try again

### Requirement: Copy resume prompt
Wherever a handover exists (the Timeline card, the session card, a handed-over row of the All sessions list and the handover issue) a Copy resume prompt button SHALL copy the handover's resume prompt, and the button SHALL show Copied with a check icon and an inline status "Resume prompt copied. Paste it into Claude Code." and no toast. It SHALL be absent where no handover exists and disabled with its reason where it cannot work.

#### Scenario: Copied
- **WHEN** the user presses Copy resume prompt
- **THEN** the prompt is on the clipboard and the status line reads "Resume prompt copied. Paste it into Claude Code."

#### Scenario: No handover
- **WHEN** a session has no handover
- **THEN** no Copy resume prompt is shown

### Requirement: Handover issue lines on cards and in the confirmation
A handed-over card SHALL show its issue line (the issue title, its status and where it was resumed) and, after a handover is written, "Handover written. Issue created: <title>". When the issue failed the card SHALL say "Handover written. The issue could not be created. The handover still stands." with Read handover and Retry creating the issue. The Write handover confirmation SHALL carry the line "It also creates an issue to track resuming." A session that carries an issue SHALL show the chip "Resumes: <issue title>".

#### Scenario: Issue failed
- **WHEN** the handover was saved and its issue could not be created
- **THEN** the card shows the issue-failed line, Read handover and Retry creating the issue

#### Scenario: Carrier chip
- **WHEN** a new session carries a handover issue
- **THEN** its card shows "Resumes: Resume: <title>"

### Requirement: Timeline cards offer Summarise and Write handover
Each Timeline card SHALL offer Summarise and Write handover as normal (not primary) buttons beside Copy resume command. Pressing one SHALL open the confirmation of `claude-on-request`, then show Running ("Writing the handover with Claude Sonnet. You can leave this page."), then Done ("Handover written." or "Summary added to the card: checkpoint HH:MM, written by Claude Haiku.") or Failed ("The handover could not be written: <reason> Nothing was saved.") with Retry. When a session has no new text, Summarise SHALL be off with "Nothing new since the last summary at HH:MM." On Working and Working in background the buttons SHALL be off with "A turn is running. Wait until it ends.", on Needs you with "Answer the question first.", and on another device with "Only on the PC the Ledger runs on." The reason SHALL be text next to the buttons, not only a tooltip. On a Handed over card Write handover SHALL read Write handover again.

#### Scenario: Confirm and run
- **WHEN** the user presses Write handover and confirms
- **THEN** the card shows Running, then Handed over with Read handover

#### Scenario: Cancel
- **WHEN** the user presses Cancel in the dialog
- **THEN** nothing runs and the card is unchanged

#### Scenario: Not offered
- **WHEN** the card is Working
- **THEN** both buttons are off and the turn-running reason is shown

#### Scenario: Remote device
- **WHEN** the page is open on another device
- **THEN** both buttons are off with the PC-only reason

### Requirement: The progress report can summarise missing notes
The progress report SHALL offer one button, Summarise missing notes, for the finished sessions (Ended or Handed over) in its range that have no summary. Pressing it SHALL show one combined estimate ("Summarise N sessions with Claude Haiku? Sends about X tokens in total and replies with up to about Y."), at most 10 sessions per press with the 10 newest chosen and the rest said to remain, then Running k of N, then Done. A failed session SHALL be named, the sessions that worked SHALL stay saved, and Retry failed ones SHALL show a new combined estimate for just those. When none is missing the button SHALL be off with "Every finished session already has a summary."; on another device with "Only on the PC the Ledger runs on." A finished session without a summary SHALL show "No summary yet", and sessions still running SHALL never be summarised here.

#### Scenario: Two missing
- **WHEN** two finished sessions have no summary and the user confirms
- **THEN** both are summarised and their rows show the new summaries

#### Scenario: One fails
- **WHEN** one of two runs fails
- **THEN** the page names it, keeps the other summary and offers Retry failed ones

#### Scenario: Nothing missing
- **WHEN** every finished session has a summary
- **THEN** the button is off with the stated reason

### Requirement: Copy resume command on session cards and rows
Every Timeline card, All sessions row and session card of a session that is not Working and not Working in background SHALL offer a Copy resume command button. Pressing it SHALL copy two lines to the clipboard: `cd "<folder>"`, where the folder is the one the session was started in, then `claude --resume <session id>`. The button SHALL be hidden on a Working or Working in background session.

#### Scenario: Copy the command
- **WHEN** the user presses Copy resume command on an Ended session started in the folder `C:\Users\<you>\Repos\the-ledger`
- **THEN** the clipboard holds `cd "C:\Users\<you>\Repos\the-ledger"` on the first line and `claude --resume <session id>` on the second

#### Scenario: Working session
- **WHEN** a session is Working or Working in background
- **THEN** its card, row and session card show no Copy resume command button

#### Scenario: Other statuses
- **WHEN** a session is Needs you, Your turn, Handed over or Ended
- **THEN** the button is shown

#### Scenario: Session left its start folder
- **WHEN** a session later changed to a folder outside the one it was started in
- **THEN** the button is enabled and the copied command uses the start folder

#### Scenario: Handover issue view
- **WHEN** the user presses Copy resume command on a handover issue's view and the carrying session changed directory
- **THEN** the copied command uses the folder that session was started in

### Requirement: Copy resume command feedback has no toast
After a successful copy the button SHALL read "Copied" with a check icon for about two seconds and then return to its label. An inline status line under it SHALL read "Resume command copied. Paste it in a terminal." and SHALL be announced as a status message. The line SHALL keep its space when empty, and no toast SHALL appear.

#### Scenario: Copied state
- **WHEN** the user presses Copy resume command
- **THEN** the button shows "Copied" with a check icon, the status line shows the message, and no toast appears

#### Scenario: State reverts
- **WHEN** about two seconds pass after a copy
- **THEN** the button returns to "Copy resume command" and the status line is empty but still occupies its space

### Requirement: Copy resume command is disabled when the folder is gone
When the folder the session was started in no longer exists, the Copy resume command button SHALL be disabled and the text "Folder no longer exists" SHALL be shown beside it. Nothing SHALL be copied. The server SHALL report whether the folder exists with each session it lists.

#### Scenario: Folder deleted
- **WHEN** the folder a session was started in has been deleted
- **THEN** the button is disabled and "Folder no longer exists" is shown

#### Scenario: Subfolder after a cd
- **WHEN** a session was started in a folder and later ran `cd` into a subfolder
- **THEN** the copied command uses the folder it was started in

### Requirement: The app has no Terminals section
The app SHALL NOT offer a Terminals page, a device pairing page, a Terminals navigation item or an Open in terminal action. An address under `/terminals` SHALL redirect to the Live page, as any unknown address does.

#### Scenario: Old address
- **WHEN** the user opens `/terminals` or `/terminals/devices`
- **THEN** the app shows the Live page

#### Scenario: Navigation
- **WHEN** the navigation is drawn on any device and width
- **THEN** it has no Terminals item
