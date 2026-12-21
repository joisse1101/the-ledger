# Design: track a session's background tasks

## Context

A portal session is one Claude Agent SDK client held by the terminal host (`api/app/terminal_host/sessions.py`). The host reads the client's messages, keeps the events of the current turn for replay, and hands each message to the attached viewers. The backend's WebSocket route relays host frames to the browser unchanged (`wiki/contributing/backend/API-Routes.md`, the terminal socket). Today the four SDK task messages travel as events and the page hides them (`SILENT_KINDS` in `web/src/lib/conversation.ts`).

Known, read in the SDK source (claude-agent-sdk 0.2.190, pinned in `api/requirements.txt`): `TaskStartedMessage` has `task_id`, `description`, `tool_use_id`, `task_type`; `TaskProgressMessage` has `task_id`, `description`, `usage`, `last_tool_name`; `TaskNotificationMessage` has `task_id`, `status` (completed, failed or stopped), `output_file`, `summary`; `TaskUpdatedMessage` has `task_id`, `patch`, `status` (pending, running, paused, completed, failed, killed) and optional `session_id` and `uuid`; its `status` is read from `patch["status"]` by the parser, so the status is in the patch and the attribute is a copy (it is `None` when the patch has no status). `TaskNotificationMessage.output_file` is a required string, `""` when the CLI has none. The SDK exports `TERMINAL_TASK_STATUSES` (completed, failed, stopped, killed) and documents that a task may end through either message. No message carries a task name or a running count.

Confirmed by reading the SDK source and searching the text of the bundled Claude Code program (`claude_agent_sdk/_bundled/claude.exe`), with no live session (a live spike was not run, because tests and checks use mock data only):

- The Agent tool is named "Agent" in the bundled program; "Task" also appears as a tool name constant, so `SUBAGENT_TOOL_NAMES` keeps both.
- `task_type` is the task's internal type: `local_bash` for a background shell command, `local_agent` for a sub-agent, and `local_workflow` for a workflow (also seen: `local_command`, `local_script`, `remote_agent`).
- The CLI's started message also carries `subagent_type` (only for `local_agent`), `is_backgrounded` and `owned_by_subagent`. The SDK dataclass drops them, but they stay in `message.data`. So the name can come from `data["subagent_type"]` without the tool-use lookup; the lookup stays as the second source.
- `TaskStartedMessage` has no `output_file`; it is set only in the notification, as `""` when absent.

Unconfirmed, because no live session was run: that a sub-agent task's `tool_use_id` equals the `id` of an Agent tool-use block seen earlier in the same session (the program fills it from the task's `toolUseId`, which suggests it does); whether paused or pending are ever emitted (the SDK type allows them); and whether the list should survive `/clear`. The fall-back chain stands for each: name from `data["subagent_type"]`, then the tool-use lookup, then `task_type`, then `description`; a paused or pending status counts as waiting; and a missing `tool_use_id` match only loses the lookup name.

## Decisions

### The host owns the list and sends it as a full snapshot

The list lives in the host, in a new pure module `api/app/terminal_host/tasks.py` (a `TaskBook` class with no I/O), used by `Session`. A viewer that reconnects gets only the current turn's events replayed, so a page cannot rebuild tasks that started in an earlier turn. The host sends the whole list as `{"type": "tasks", "tasks": [...], "omitted": 0}` after `status` in `Session.attach()`, and again on every change. A snapshot is at most 20 small items, so it costs less than a delta protocol and cannot get out of step after a dropped frame. The alternative, deltas keyed by task id, was rejected for that reason.

Each item is `{id, name, description, state, end_status, started_at, ended_at, last_tool, summary, output_file, unfinished}`. `state` is one of running, waiting, done, failed. `end_status` keeps the SDK's word (completed, failed, stopped, killed) so `terminal-tasks-view` can say "ended" for a task the user stopped. `started_at` and `ended_at` are the host's clock when the message arrived, because no message carries a time. The frame is additive, so `HOST_PROTOCOL` stays 2 and the web page ignores a frame it does not know. A progress message that changes nothing the item shows (same last tool) sends no frame, so a chatty task does not flood viewers.

### Starts minus ends, from either message

A task is active from its started message until a terminal status arrives in a notification or an update. Counting is the list itself: running plus waiting is the active count. Stopped and killed count as done, because the task did not fail; `end_status` tells them apart. A message about an unknown task id is ignored, except that a terminal status for an id in the left-out set removes it from that set. After `/clear` the list is kept, because background processes do not stop when the conversation is cleared (assumed; the spike checks it).

### Naming through the Agent tool call

The SDK has no task name. The host watches `AssistantMessage` content for tool-use blocks whose name is "Agent" or "Task" and remembers `block.id` to `input["subagent_type"]` (at most 100 remembered, oldest dropped). When a started message arrives, its `tool_use_id` looks the name up. The started message's `data["subagent_type"]` is read first when present (see the confirmed list above). The fall-back is `task_type`, then `description`, as decided. The spike may show a different tool name; the set of names is one constant, `SUBAGENT_TOOL_NAMES`.

### The 21st task and the 20-task cap

`MAX_BACKGROUND_TASKS = 20` goes in `api/app/core/terminal_host.py` with the other host constants. It is a design choice (the design file says "at most 20"), not an SDK limit. The design also says finished tasks stay until the session ends, so a cap needs a written exception. Chosen: when a 21st task starts, remove the oldest done task; if none is done, the oldest failed task (a failure is the thing the design most wants not to be missed, so it goes last); if every listed task is still running or waiting, do not list the new one and count it in `omitted`. The page shows the count as a line, so a user is not told "20 tasks" while 21 run. Alternatives: refuse to track (loses data silently), or grow without a limit (the design caps the list). The case of 20 simultaneous active tasks is rare, so the extra line is small.

### Unfinished on session end

`Session.mark_exited()` marks running and waiting tasks `unfinished: true`, keeps their state word out of the counts, and broadcasts the `tasks` frame before the exit. The state field is left as it was, so the record shows what the task was doing. The page counts unfinished tasks apart. This holds for a crash as well as for End session, since both go through `mark_exited`. Tasks are lost when the session is purged after retention (10 minutes) or when the host restarts, as the other session state is.

### The page: one frame, one hook field, one component

`parseTerminalFrame` (`web/src/api/terminalSocket.ts`) validates the frame and drops items that lack an id or a known state. `useTerminalSession` stores the last snapshot as `tasks` and replaces it whole on each frame, so a replay cannot double a task. A new `TaskBar` component (`web/src/components/terminals/TaskBar.tsx`) draws the bar and the list; `TerminalViewPage.tsx` places it above `ConversationView`. The conversation keeps hiding the task messages, so the log is unchanged.

### The list is read-only here and has no phone sheet

`terminal-tasks-view` owns picking a task, "Back to main", End task and the phone sheet "Tasks in this session". To keep this change reviewable and to avoid building the phone sheet twice, the list is one inline panel that opens under the bar at every width, with rows that are not interactive. The view change replaces the panel on phones with the sheet and makes rows pickable.

### Bar wording and states

The bar reads "N background tasks", with "1 background task" for one, then the counts in the order failed, running, waiting, done, zero counts left out, as the design shows ("1 failed · 1 running · 1 done"). A failed task has a cross and the word "Failed" as well as colour, as the design's status shapes do. After the session ends the bar shows "N unfinished" in place of the running and waiting counts.

## Design files followed

- `FlowTerminal.dc.html`, section "Background tasks": the bar text, the zero counts left out, Main first then start order, at most 20, finished tasks kept until the session ends, Unfinished at the end, either message ends a task.
- `TerminalStates.dc.html`, frame 8 (a task failed): the three-task bar and the row layout (name, time, state, description).
- `Terminals.dc.html`, `SessionTablet.dc.html` and `TerminalPhone.dc.html`: the bar's place above the conversation, its summary line.

## Departures from the design

- Frame 8 of `TerminalStates.dc.html` says a finished or failed task "stays in the list until you open it". `FlowTerminal.dc.html` says finished tasks stay until the session ends. This change follows the Flow rule because it is the behaviour rule and "until you open it" needs the task view, which is built later. If the user wants a task to disappear once opened, `terminal-tasks-view` adds that.
- The design has no wording for the 21st-task case, so the exception above and the "omitted" line are added.
- The phone shows the same inline list instead of the "Tasks in this session" sheet until `terminal-tasks-view`.

## Risks and open questions

- If the spike shows that sub-agent `tool_use_id` does not match any Agent tool-use block, names fall back to `task_type`, which may read as a code ("local_bash"). That is acceptable for this change; the description is shown beside it.
- A task that ends while no viewer is attached is still recorded, because the host reads messages whether or not a viewer is attached. Messages emitted while the host itself is down are lost, as for everything else.
- Task `usage` and token counts are not shown; they are not in the design.
- No open question needs the user.
