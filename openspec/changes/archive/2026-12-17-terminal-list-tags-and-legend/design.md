# Design

## Context

Today the phone list (`PhoneSessionList`, `IconLegend`, `StatusDot`) is the only list that has tags and a legend. Each card is built from `SessionRow` (`web/src/lib/terminalRows.ts`), which joins a terminals row to its live item. The list route (`list_all_sessions` in `api/app/services/terminal_service.py`) already returns `permission_mode` and `changes` per row. Changes 1 to 5 are assumed merged: the rail exists (1), portal rows carry `model` from the host (2), `ended_by` and a crashed state exist (3), the limit banner and the four mode names exist (4), and the host keeps a task list per session (5).

Design files followed: `TerminalsPhone.dc.html` (the "Terminals list" frame: groups, tags, legend, empty state, `{{capText}}` limit banner), the rail rows of `Terminals.dc.html` and `SessionTablet.dc.html`, and `TerminalStates.dc.html` frame 3 ("The list and rail show Crashed with a warning icon").

## Goals / Non-Goals

**Goals:** show the model and a task count on every row, mark a crash, make the legend match the cards, and give the phone list its empty state.

**Non-goals:** a legend on the desktop and tablet (the design has none there); a task list or task actions (changes 5 and 6); any new git or SDK call.

## Decisions

### Where the two new fields come from

`model` and `task_count` are read from the host's session record, so the list never asks the SDK or git for them. `Session.record()` already carries `permission_mode`; it gains `task_count`, the number of tasks in state running or waiting in the change 5 list, and 0 once the session has ended (the tasks are then "Unfinished", not live). `model` is the field change 2 added to the record. `list_all_sessions` copies both onto portal rows through `**s`, and `_terminal_row` sets `model: null`, `task_count: 0` for terminals the portal does not run, so every row has both keys. `session_row_json` fills the keys when a row lacks them. The alternative of counting in the browser from a socket was rejected because the list has no socket per session.

### What "N tasks" counts

It counts tasks that have not ended (running or waiting), not tasks ever started, because the tag says what is going on now. The design's example, "1 task" on an idle row, fits either reading, so this is our choice. Finished tasks are visible in the session's own task bar (change 5).

### Tag rules

The model tag shows only when the model is known; before the first init message or reply there is no placeholder, as decided for the whole plan. The task tag shows only when the count is above zero. An ended or crashed row shows no task tag. The design's ended row ("weather-cli") shows no tags at all; we keep the model tag on an ended row when it is known, which the design neither shows nor forbids. This is a small departure and cheap to remove.

### Crashed

`SessionStatus` gains `crashed`, derived from change 3's `ended_by === "crash"` (an exited row with `ended_by` "user" or unknown is `ended`). `StatusDot` gains a triangle shape; the row text is "Crashed" (the design's wording in the list; the exit code appears inside the session, not here). Crashed rows go in "Idle and ended" with Resume, like ended ones, so the three groups stay as the design has them. `ended_by` is lost when the host restarts or purges the session (change 3), so such a row falls back to `ended`. A row still starting (change 4) is grouped under "Working".

### Legend

The legend is the design's list, in the design's order. The mode names come from `MODE_OPTIONS`, so they follow change 4's rename of "Ask nothing" to "Auto-approve". That creates a clash: the current legend has a bolt entry "Auto-approve" for the unrelated switch that approves relayed prompts. The design shows only the four modes, so we keep the bolt indicator on cards (it still carries information) but rename its legend entry and its screen-reader label to "Relayed prompts approved automatically". This departs from the design in one entry and avoids two meanings for one word. The cross and the tick are the task icons from change 5; if change 5 did not add reusable icon components, this change adds `CrossIcon` and `CheckIcon` to `web/src/components/icons.tsx`. The legend stays phone-only, as in the design; the rail's rows use tooltips and accessible names from the same label table.

### Rail rows

The rail rows (change 1) and phone cards share one tag component taking a `SessionRow`, so the two cannot drift. Row grouping in the rail uses the same group table as the phone list.

### Empty state and limit

`PhoneSessionList` currently renders nothing when there are no rows, and the page prints "No sessions to show.". That text is replaced by the design's "No terminals yet" block. The limit banner is built in change 4; here it only has to sit above the groups and above the empty state, and not replace them. We do not rebuild it.

## Risks / Trade-offs

- A task count taken from the 5 s list poll can lag the session's own task bar by a few seconds. Accepted: the bar is the live view.
- `ended_by` is not kept after a host restart, so a crash may later look like a normal end in the list.
- If change 3 named the crashed status or field differently, the tasks must follow its merged code. The first task group checks this.

## Open Questions

None that block the build.

## Merged names (checked in task group 1)

- `Session.record()` carries `model` (the string, or null until the first reply) and `ended_by`: `"user"`, `"crash"`, or null for a clean exit on its own. These match the design above, so no name differs.
- The crashed status is derived on the web from `status === "exited"` and `ended_by === "crash"` (already in `terminalRows.ts`).
- The host's task list is `Session.task_book` (`TaskBook`, `api/app/terminal_host/tasks.py`). Task states are `running`, `waiting`, `done`, `failed`; the active ones are running and waiting. `snapshot()` returns the listed tasks and the omitted count. `task_count` counts the listed active tasks only, as the task bar does.
- Change 5 added no icon components for a failed or finished task: `TaskList.tsx` draws an inline cross and tick (`StateMark`). This change adds `CrossIcon` and `CheckIcon` to `icons.tsx`.
- The rail (`SessionsRail.tsx`) has its own `Row` and `RowBody` and does not reuse the phone card, so the shared tag component is imported by both.
- Carried from earlier notes and done here: the wide branch of `TerminalsPage` is removed, phone cards open ended portal sessions like the rail rows, and the Live legend's duplicate "Auto-approve" is renamed.
