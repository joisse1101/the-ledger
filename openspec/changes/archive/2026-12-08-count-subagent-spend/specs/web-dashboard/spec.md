# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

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
