# Design

## Context

This change lets a viewer open, read and end a background task. It builds on `terminal-tasks-tracking`, which keeps the task list in the terminal host (`api/app/terminal_host/sessions.py`) and sends it to every viewer. From that change's design (read, not yet merged): the host holds the list in a pure `TaskBook` class (`api/app/terminal_host/tasks.py`) and sends it as a `{"type": "tasks", "tasks": [...]}` snapshot whose items are `{id, name, description, state, end_status, started_at, ended_at, last_tool, summary, output_file, unfinished}`. The page stores it as `tasks` in `useTerminalSession` and draws it in `TaskBar` (`web/src/components/terminals/TaskBar.tsx`), as an inline panel with rows that are not interactive. This change makes the rows pickable and replaces the panel on phones with the sheet. If the merged names differ, this change follows the merged ones.

Facts checked in code. The browser relay (`api/app/routers/terminal_relay.py`) forwards every browser frame to the host untouched, except `set_mode` to a PC-only mode, so a new `end_task` frame needs a host parser entry (`parse_inbound` in `api/app/terminal_host/server.py`) and nothing in the relay. The page already ignores the four task message kinds in the conversation (`web/src/lib/conversation.ts`), so task messages never appear in the main conversation.

Facts from the SDK (verified in claude-agent-sdk 0.2.190, pinned in `api/requirements.txt`). `ClaudeSDKClient.stop_task(task_id)` exists. A stopped task reports as `TaskUpdatedMessage` with status `killed`, and a `TaskNotificationMessage` with status `stopped` may or may not follow. A failed task's `TaskNotificationMessage` carries `summary`. No message carries an exit code.

Unchecked: what a task's output file holds while the task runs. The first task group is a spike for that.

## Goals / Non-Goals

**Goals:**
- Open any task from the list and read its output.
- End a running or waiting task, and nothing else, from its view.
- Keep the task view useful after the session ends.

**Non-Goals:**
- No way to send input to a task. Tasks report to the main conversation.
- No interrupt of the main turn (see `terminal-session-end-resume`).
- No streaming of output files over the socket.

## Decisions

### Task view is page state, not a route

The page keeps "which task is open" as state of the session page. Back to main clears it. The alternative, a route per task, would put a task id in the URL and break when the task is purged. Because task view is a view of the same session, the socket and the draft in the message box stay mounted, which satisfies "nothing typed is lost". The draft survives because the message box component is hidden, not unmounted.

### One output route with two sources

The page reads output with `GET /api/terminals/{session_id}/tasks/{task_id}/output`, which returns `{text, truncated, source}` where `source` is `file` or `progress`. The backend asks the host through a new control op `task_output`; the host looks the task up in its own list and reads only that task's `output_file`. The path comes from the SDK message and never from the browser, so the route cannot be used to read arbitrary files. The read is capped at 200 KB (named constant `TASK_OUTPUT_MAX_BYTES`), keeping the newest part.

Why in the host: it owns the task list, so the check "is this task listed" and the file read sit together. Alternative: the backend reads the file, which needs the list passed across and repeats the check.

### Fallback when the spike says the file is not useful

If the spike shows the output file is empty, absent or unreadable while a task runs, the host answers from progress lines instead. The host keeps up to 200 lines per task (named constant `TASK_PROGRESS_MAX_LINES`), each built from a `TaskProgressMessage` (its description and `last_tool_name`) and from the final notification `summary`. This costs extra memory per task but needs nothing from the file. The route's `source` field tells the page which one it got, so the page does not change between outcomes. Until the spike runs, the implementation reads the file first and falls back to progress lines when the file is missing or empty. That order works for either spike result.

#### Spike result 1.1: what `output_file` holds (read from source, no real session)

This was checked in the SDK source and by searching strings in the bundled CLI (`claude.exe`, 0.2.190). No real session was started, so the points marked unconfirmed were not observed running.

Confirmed from source:
- For a background shell command, the CLI tells the model "Output is being written to: <path>" and, in another message, "use Read on that path for interim output". So the file exists and is readable while the task runs, and holds what the command has printed so far.
- For a background subagent, the CLI tells the model the file is the full subagent JSONL transcript, and for a cloud agent that it holds "a partial, still-growing event log" until the completion notification. This is event data in JSON lines, not plain text.
- `TaskNotificationMessage.output_file` is a plain string (`types.py`, class `TaskNotificationMessage`); `TaskStartedMessage` and `TaskProgressMessage` carry no path. The path is therefore known only from the final notification in the SDK stream, and the host cannot read the file of a task that is still running unless the path arrives some other way.

Unconfirmed (no real session, so not observed):
- Whether the path is present on the notification for every task kind. The CLI has a branch that sets `output_file` to `""` on task notifications (and replaces a failed task's `summary` with `"error"`) when it "redacts the persisted lane"; when that branch applies to this host's stdio session was not determined.
- Whether the file is still on disk after the session ends or the task is purged.
- Whether a subagent's JSON-lines file reads usefully as text.

Consequence: the file is useful for a finished shell task, and for a running one only when the path is known. The host must treat an empty path, a missing file and an unreadable file the same way and answer from progress lines. The `source` field in the route's answer already allows this.

#### Decision 1.3: order of sources

File first, progress lines as fallback, as in the default above. The spike did not show that the file is useless; it showed that the file is usually good for shell tasks and can be absent (empty path) or hard to read (JSON lines for agents). Progress lines are always available, so they stay as the fallback and cover the unconfirmed cases above. The route returns `source: "file"` only when the file gave non-empty text; otherwise `source: "progress"`.

### Refresh by polling, not push

While a running task is open the page refetches the output every 3 seconds (named constant `TASK_OUTPUT_POLL_MS`) and stops when the task ends or the view closes. A file has no change event, and a push channel for it would grow the host. A finished task is fetched once.

### End task is a frame, and the state changes only on the SDK's word

The page sends `{type: "end_task", task_id}` over the existing socket. The host checks the task is running or waiting, calls `client.stop_task(task_id)` and returns. It does not mark the task ended itself. The task list changes when the `killed` or `stopped` message arrives, through the end rule already in `terminal-tasks-tracking`, which records it in `end_status` (either message type ends a task). This keeps one rule for ending and handles the unclear `stopped` follow-up: either message is enough. The button reads "Ending..." from press until the list says the task ended. An `error` frame, which the host already uses, reports an unknown task, an ended task or an SDK refusal.

Because ending is by SDK status, a stop the SDK ignores leaves the button on "Ending..." forever. A timeout of 10 seconds (`END_TASK_TIMEOUT_MS`) resets the button and shows "Couldn't end the task".

### Failed task error text

The design says the error comes "from the final result message". The SDK's `ResultMessage` belongs to the whole turn, not to a task, so the build uses the failed task's own `TaskNotificationMessage.summary` instead. This is a departure from the design file, made because the result message cannot be tied to one task.

Spike result 1.2 (from SDK source and bundled CLI strings; no real session). `TaskNotificationMessage` has the fields `task_id`, `status` (`completed`, `failed` or `stopped`), `output_file`, `summary`, `uuid`, `session_id`, optional `tool_use_id` and `usage` (`types.py`, class `TaskNotificationMessage`). There is no `exit_code` field. `summary` is the CLI's one-line text, not a raw error. For a failed shell task the CLI builds it as `<description> failed` and appends ` with exit code N` when the code is known (function `plt` in the CLI), so the exit code is in the text when it exists. For a stopped task the text is `<description> was stopped`. Unconfirmed: the CLI has a branch that replaces a failed task's `summary` with `"error"` when it redacts the persisted lane; the page must therefore accept `"error"` as a summary.

Order after `client.stop_task(task_id)` (`client.py`, docstring of `stop_task`): a `TaskUpdatedMessage` with terminal status `killed` follows; a `TaskNotificationMessage` with status `stopped` "may follow, but is sometimes suppressed". `types.py` (`TERMINAL_TASK_STATUSES`) says to treat either message as the end. Confirmed: killed-update is the one to rely on. Unconfirmed: the relative order when both arrive and how often the notification is suppressed; the end rule already accepts either order.

The design also shows "Failed, exit code 1": no SDK message carries an exit code, so the build shows "Failed" plus the summary, and shows an exit code only if the summary text holds one. This is a visible difference from `TerminalStates.dc.html` frame 8.

### After the session ends

The host keeps the task list and progress lines until the session is purged (`EXITED_RETENTION_SECONDS`). The output file may still be read after exit. When the session is purged or the file is gone, the route answers 404 and the view says "Output is no longer available". Running and waiting tasks show "Unfinished" (the `unfinished` flag from `terminal-tasks-tracking`); this change only removes their End task button.

### Layout

Follows `Terminals.dc.html`, `SessionTablet.dc.html` and `TerminalPhone.dc.html`: the task bar and list above the conversation, a "Viewing <task>, a background task" line with Back to main, End task in the status line, the "Tasks report back..." line in place of the message box, and the phone sheet "Tasks in this session". Terminal states frame 8 shows a failed task. The build reuses the task bar and list components from `terminal-tasks-tracking`.

## Risks / Trade-offs

- [The output file may hold only a path or nothing while the task runs] -> The spike decides; the fallback to progress lines is built in either way.
- [Polling every 3 seconds adds host reads per open task view] -> One viewer and one open task is the normal case; reads are capped at 200 KB and stop when the view closes.
- [An output file may hold secrets from the task] -> It is served only to callers who may already open the session and read its conversation, and the text is never logged.
- [The `stopped` and `killed` messages may arrive in either order or only one] -> The end rule accepts either, so the order does not matter.
- [Progress lines add memory per task] -> Capped per task by `TASK_PROGRESS_MAX_LINES`, and the 20-task cap bounds the total.

## Open Questions

None that change the approach. The spike result decides only which source the route usually returns.

## Follow-up on another design note

Frame 8 of `TerminalStates.dc.html` says a finished task stays "until you open it"; `FlowTerminal.dc.html` says until the session ends. As `terminal-tasks-tracking` decided, the Flow rule holds: opening a task does not remove it.

## UI review departures (task 6.1)

Reviewed on mock data at 390, 768 and 1280 px. Fixed: a 404 from the output route no longer raises the stale-data banner; the main conversation's permission card is hidden in a task view with the line "Claude is waiting for you in the main conversation."; the Viewing line reads "Status · description"; the ended-session notice shows only in the main view. Departures kept: the task bar's counts do not change to "Viewing <name>" while a task is open (the Viewing line says it); the status line also reads "Task done" and "Task failed" (the design shows only running, waiting and unfinished); "Ending..." uses three plain dots. Not checked: a visible focus ring, measured contrast, and the design artboards rendered in a browser (compared from their markup and text).
