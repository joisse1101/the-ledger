## ADDED Requirements

### Requirement: The session host keeps a list of each portal session's background tasks
The session host SHALL list each portal session's background tasks, each with an id, name, description, start time and state. A task SHALL start as "running" and SHALL end on a terminal status (completed, failed, stopped or killed) in either a task-notification or a task-updated message. A paused or pending status SHALL show as "waiting". Completed, stopped and killed SHALL be listed "done", and failed "failed". The host SHALL count starts and ends itself, as the SDK sends no running count.

#### Scenario: Task starts and ends by notification
- **WHEN** the SDK reports task `t1` as started and later sends a notification for `t1` with status completed
- **THEN** the list shows `t1` as running after the first message and as done after the second

#### Scenario: Task ends by update only
- **WHEN** the SDK reports task `t2` as started and later sends only a task-updated message for `t2` with status killed
- **THEN** the list shows `t2` as done, and the count of running tasks drops by one

#### Scenario: Task is paused
- **WHEN** a task-updated message gives a running task the status paused
- **THEN** the list shows that task as waiting, and shows it as running again when a later update gives it the status running

#### Scenario: Failed task keeps its reason
- **WHEN** a notification for a task has status failed and a summary
- **THEN** the list shows the task as failed and keeps the summary

#### Scenario: Update for a task never started
- **WHEN** a progress or update message names a task id the host has not seen start
- **THEN** the list is unchanged

### Requirement: A background task is named after the sub-agent that runs it
The host SHALL name a task by the `subagent_type` input of the tool call that started it, matched through the task's tool-use id. When the task has no such call, the host SHALL use the task's type, and when that is missing, its description. The host SHALL keep the SDK's description next to the name.

#### Scenario: Sub-agent task named by its type
- **WHEN** Claude calls the Agent tool with `subagent_type` "test-runner" and the SDK then reports a task whose tool-use id is that call's id
- **THEN** the task is named "test-runner" and keeps its description

#### Scenario: Task without an Agent call
- **WHEN** the SDK reports a task with no matching Agent tool call and with task type "local_bash"
- **THEN** the task is named "local_bash"

#### Scenario: No type at all
- **WHEN** a started task has no matching call and no task type
- **THEN** the task is named by its description

### Requirement: The task list holds at most 20 tasks and keeps finished ones
The host SHALL list at most 20 background tasks per session (a design choice, not an SDK limit), and finished tasks SHALL stay until the session ends. When a 21st task starts, the host SHALL remove the oldest done task, or else the oldest failed task. When all 20 are running or waiting, it SHALL leave the new one out and report how many it left out, counting down as they end.

#### Scenario: Finished tasks stay
- **WHEN** a task finishes and the session keeps running for another hour
- **THEN** the task is still in the list, marked done

#### Scenario: Oldest done task makes room
- **WHEN** 20 tasks are listed, three of them done, and a 21st task starts
- **THEN** the oldest done task is removed and the new task is listed

#### Scenario: Failed tasks removed last
- **WHEN** 20 tasks are listed, one failed and the rest running, and a 21st task starts
- **THEN** the failed task is removed and the new task is listed

#### Scenario: All 20 still active
- **WHEN** 20 tasks are listed and all are running or waiting, and a 21st starts
- **THEN** the 21st is not listed, the left-out count is 1, and it returns to 0 when that task ends

### Requirement: Tasks that have not finished when a session ends are marked unfinished
When a portal session ends, whether the user ended it or it crashed, the host SHALL mark every task that is running or waiting as unfinished and SHALL keep the whole list for as long as the session stays listed. An unfinished task SHALL NOT be counted as running or waiting.

#### Scenario: Session ended with a task running
- **WHEN** a session with one running task is ended
- **THEN** the task is marked unfinished and the final task list is sent to every viewer before the exit

#### Scenario: Done tasks unchanged
- **WHEN** the session ends while one task is done and one is running
- **THEN** the done task stays done and only the running task is marked unfinished

### Requirement: A viewer receives the task list when it connects and when it changes
The host SHALL send the full task list to a viewer as a `tasks` frame straight after the status frame when the viewer connects, even when the session is idle and no events are replayed, and SHALL send it again to every viewer whenever a task is added, changes state, changes its last tool or summary, is removed, or is marked unfinished. A frame SHALL carry every listed task in the order they started and the count of tasks left out. The server's relay SHALL pass the frame to the browser unchanged.

#### Scenario: Reconnect after an earlier turn
- **WHEN** a task started in a turn that finished before the viewer connected, and a viewer opens the session
- **THEN** the viewer receives that task in its first `tasks` frame

#### Scenario: Change while watching
- **WHEN** a viewer is connected and a task changes from running to done
- **THEN** the viewer receives a new `tasks` frame with that task done

#### Scenario: Session without tasks
- **WHEN** a viewer connects to a session that has never run a background task
- **THEN** the viewer receives a `tasks` frame with an empty list

#### Scenario: Older page ignores the frame
- **WHEN** a page that does not know the `tasks` frame receives one
- **THEN** it ignores it and keeps working

### Requirement: The session view shows a bar of the session's background tasks
While the session has at least one task, the view SHALL show above the conversation a bar reading "N background tasks" ("1 background task" for one), then a count per state in the order failed, running, waiting, done, with zero counts left out. After the session ended, the bar SHALL show unfinished tasks in place of running and waiting. The bar SHALL open and close a task list at every width, and a failed state SHALL show a cross and its word.

#### Scenario: Counts per state
- **WHEN** a session has one failed, one running and one done task
- **THEN** the bar reads "3 background tasks" with "1 failed", "1 running" and "1 done", and no waiting count

#### Scenario: No tasks
- **WHEN** a session has no tasks
- **THEN** no bar is shown

#### Scenario: Bar after the session ended
- **WHEN** a session ended with two running tasks and one done task
- **THEN** the bar reads "3 background tasks" with "2 unfinished" and "1 done"

#### Scenario: Counts follow the host
- **WHEN** a running task finishes while the page is open
- **THEN** the bar's counts change without a reload

### Requirement: The task list shows Main first and then the tasks in start order
The task list the bar opens SHALL show a row "Main" for the session's own conversation first, then each listed task in the order it started, newest last. Each task row SHALL show the name, the time it started, its state word and its description, and a failed task SHALL show a cross and "Failed". A task marked unfinished SHALL show "Unfinished". In this change the rows are read-only: picking a row does nothing.

#### Scenario: Order of rows
- **WHEN** tasks started in the order test-runner, general-purpose, task-applier
- **THEN** the list shows Main, test-runner, general-purpose, task-applier

#### Scenario: Left-out tasks
- **WHEN** the host reports that one running task was left out of the list
- **THEN** the list ends with a line saying that one more task is running and not listed
