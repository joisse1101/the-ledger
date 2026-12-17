## ADDED Requirements

### Requirement: A background task can be opened in a task view
Picking a task in the task list SHALL replace the main conversation with a task view. It SHALL show the line "Viewing <task name>, a background task", the task's output, and a "Back to main" button that returns to the main conversation. A phone SHALL list the tasks in a sheet titled "Tasks in this session".

#### Scenario: Open a task
- **WHEN** a viewer picks the task "test-runner" in the task list
- **THEN** the page shows "Viewing test-runner, a background task" and that task's output
- **AND** a "Back to main" button is shown

#### Scenario: Go back to main
- **WHEN** a viewer presses "Back to main" in a task view
- **THEN** the main conversation is shown again, at the place it was left

#### Scenario: Pick a task on a phone
- **WHEN** a viewer on a phone opens "Tasks in this session" and picks a task
- **THEN** the sheet closes and the task view is shown

#### Scenario: A finished task stays until opened
- **WHEN** a task has finished or failed and the viewer has not opened it
- **THEN** it stays in the task list for the rest of the session

### Requirement: The message box is hidden while a task is viewed
While a task view is open, the view SHALL hide the message box and the quick replies and SHALL show the line "Tasks report back to the main conversation. Go back to main to message Claude." with a "Back to main" button. Nothing typed in the main message box SHALL be lost by opening and leaving a task view.

#### Scenario: Message box hidden in a task view
- **WHEN** a viewer opens a task view
- **THEN** no message box is shown
- **AND** the line "Tasks report back to the main conversation. Go back to main to message Claude." is shown

#### Scenario: Draft kept
- **WHEN** a viewer has typed text in the message box, opens a task view and goes back to main
- **THEN** the typed text is still in the message box

### Requirement: A task view shows the task's output
A task view SHALL show the output of that task and SHALL update it while the task runs. The output SHALL come from the task's own output file when the host can read it, and otherwise from the progress lines the session received for that task. It SHALL say "No output yet" when there is none, and SHALL say so when the output is cut at the size cap.

#### Scenario: Output of a running task updates
- **WHEN** a viewer has a running task open and the task makes progress
- **THEN** the newest output appears without a reload

#### Scenario: No output yet
- **WHEN** a viewer opens a task that has produced no output
- **THEN** the view says "No output yet"

#### Scenario: Large output is cut
- **WHEN** a task's output is larger than the size cap
- **THEN** the view shows the newest part and says that earlier output is not shown

#### Scenario: Only a listed task's output is served
- **WHEN** a request asks for the output of a task id that is not in the session's task list
- **THEN** the server answers that the task was not found and reads no file

#### Scenario: A path outside the task is never read
- **WHEN** a task's output file path is not a file the SDK reported for that task
- **THEN** the server does not read it

### Requirement: A running or waiting task can be ended from its task view
While a task view is open, a task whose state is running or waiting SHALL show an "End task" button in the status line. Pressing it SHALL send an `end_task` frame, and the host SHALL ask the SDK to stop that task. The task SHALL change to an ended state only when the SDK reports a terminal status for it. A finished or failed task SHALL show no End task button, and ending a task SHALL NOT end the session.

#### Scenario: End a running task
- **WHEN** a viewer presses "End task" on a running task
- **THEN** the host asks the SDK to stop that task
- **AND** the button reads "Ending..." until the SDK reports the task's terminal status
- **AND** the session keeps running

#### Scenario: Waiting task
- **WHEN** a viewer opens a task that is waiting
- **THEN** "End task" is shown

#### Scenario: Finished task has no End task
- **WHEN** a viewer opens a task that is done or failed
- **THEN** no "End task" button is shown

#### Scenario: Unknown task
- **WHEN** an `end_task` frame names a task id that is not running
- **THEN** the host sends an error frame and changes no task

#### Scenario: The SDK refuses
- **WHEN** the SDK call to stop a task fails
- **THEN** the viewer sees an error line and the task keeps its state

### Requirement: A failed task shows why it failed
A task that failed SHALL show a cross and the word "Failed" in the task list and in the task view. The task view SHALL show the error text the SDK gave for that task, taken from its terminal message, and SHALL show no error line when the SDK gave none.

#### Scenario: Failed task
- **WHEN** a viewer opens a task that failed
- **THEN** a cross and "Failed" are shown with the error text
- **AND** no "End task" button is shown

#### Scenario: Failed without a message
- **WHEN** a task failed and the SDK gave no error text
- **THEN** the task view shows "Failed" and no error line

### Requirement: Task views are read-only after the session ends
When a session has ended or crashed, its task views SHALL stay readable with the output the host still holds. A task that was running or waiting when the session ended SHALL show "Unfinished" and SHALL show no "End task" button. The message box remains replaced by the Resume bar when the viewer goes back to main.

#### Scenario: Open a task after the session ended
- **WHEN** a viewer opens a task view on an ended session
- **THEN** the output the host holds is shown
- **AND** a task that was running shows "Unfinished" and no "End task" button

#### Scenario: Session ends while a task is viewed
- **WHEN** the session ends while a viewer has a running task open
- **THEN** the task changes to "Unfinished" and its End task button disappears

### Requirement: A task's output has its own read route
The app SHALL offer `GET /api/terminals/{session_id}/tasks/{task_id}/output`, behind the same bearer token and device checks as the other terminal routes. It SHALL return the task's output text, whether it was cut, and which source it came from (the output file or the progress lines). The output SHALL be capped at 200 KB, keeping the newest part. The route SHALL answer 404 for an unknown session or task, and SHALL NOT write any output text to logs.

#### Scenario: Output returned
- **WHEN** an allowed caller asks for the output of a listed task
- **THEN** the response holds the text, a `truncated` flag and a `source`

#### Scenario: Unknown task
- **WHEN** a caller asks for a task id that is not in the session's list
- **THEN** the response is 404

#### Scenario: Not allowed
- **WHEN** a caller without the token or device proof asks for the output
- **THEN** the request is refused as for any other terminal route

#### Scenario: Logs hold no output
- **WHEN** the route serves a task's output
- **THEN** the log line holds the session id, the task id, the source and the size, and no output text
