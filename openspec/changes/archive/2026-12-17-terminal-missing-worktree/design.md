## Context

Issue 144 slice 8 asks for a read-only session with "Start fresh" and a "Files unavailable" Changes tab when the folder a session worked in was removed. The design is `TerminalStates` frame 8 ("A background task failed, and the worktree is gone") and the sentence in `FlowTerminal` ("A missing worktree makes that session read-only; Start fresh opens a new empty session in the project folder and the old conversation stays here, with its tasks shown as Unfinished").

Today the service already has `_folder_exists` (used for `folder_exists` on list rows and on the session state), and `resume_session` refuses a gone folder with "the session's folder no longer exists". The host (`api/app/terminal_host/sessions.py`) knows the folder as `Session.target.path` but never checks it. The start targets come from `api/app/domain/start_targets.py`; `containing_target` finds the project that holds a path by text, so it works for a worktree folder that is already deleted.

This change assumes changes 1 to 10 are merged. Names it relies on (worktree flag, `ended_by`, task list and its Unfinished state, host heartbeat, send acknowledgement, the "Files unavailable" result of the changes route) are to be checked against merged code in the first task group; where the merged name differs, the code wins.

## Goals / Non-Goals

Goals: detect the missing folder on the host, make the session read-only, show the design's state, and start fresh in the project folder.

Non-goals: restoring or recreating the worktree; any file watching; a new view for an ended session that the host no longer holds (after retention or a host restart the page has no portal id to open, which is the existing behaviour for every ended session).

## Decisions

### The host decides, and the flag is a boolean next to the state

`folder_missing` is a new field on the session record and on the status frame, not a new `state` value. The state words (Working, Idle, Ended, Crashed) describe the process; a missing folder can combine with any of them, and frame 8 shows it on a running session. The host owns it because a reconnecting viewer only replays the current turn, and the task list and `ended_by` live there too (brief decision). An alternative was a client call to the existing `folder_exists` list field; it is polled, absent from the socket, and would make two sources of truth.

### When the host checks

It checks at attach (before the first status frame is built), on each heartbeat tick from change 7 while the session runs, and at exit. A check is one `is_dir` call on a local path, so a tick costs nothing worth caching. There is no watcher: a delete on an idle session is noticed within one heartbeat interval, which is enough because nothing the user sees depends on sub-second detection. For a running session the flag latches, because the process keeps the deleted directory as its working directory and a recreated folder is a different directory. For an exited session it is re-read on each attach, so a user who recreates the folder gets Resume back.

### Read-only means refuse input, not kill the process

Frame 8 shows the header "Running on the PC" beside "Worktree missing", so the session stays alive. The host refuses `send`, `set_mode` and `end_task` with an error frame naming the removed folder. Killing the process automatically was rejected: it would end tasks the user might still want to read the output of, and the design does not do it. The cost is that such a session holds a running slot until the user ends it; End session still works and the Start fresh button follows the limit rule of change 4.

### Tasks show Unfinished

The design text says tasks that ran there show "Unfinished", while the frame still draws Running, Failed and Done rows. This change follows the text: on the flag turning true the host marks running and waiting tasks Unfinished through the same code change 5 uses when a session ends, and the page hides End task for them. Done and Failed tasks keep their state. This is a departure from the frame's pictured rows, not from its words.

### Start fresh is a server route that takes no path

`POST /api/terminals/{id}/start-fresh` reads the folder from the session's own record, finds the containing listed project with `containing_target`, and starts a new session there with `mode` new. The client sends nothing but the id, the same rule Resume follows, so a request cannot name a folder. It uses the default permission mode ("Ask each time"), not the old session's mode: carrying over Auto-approve (`bypassPermissions`, PC-only) into a session the user did not configure is not something the page should do silently. It goes through the normal limit check. If the project folder is gone too, the refusal is "That folder no longer exists" and the panel hides the button. A refused folder outside the listed projects returns the same 403 as Resume.

### Chip wording when the session was not in a worktree

The design only shows a worktree session. A project-folder session can lose its folder as well (moved or deleted), so the chip reads "Folder missing" there; the panel heading is the design's own, which already says "folder". This is a build addition; the design does not draw it.

### Resume keeps being refused

The existing "Folder is gone" scenario says Resume is disabled and the row says the folder is gone. That requirement belongs to the end-resume change and is left as it is. This change adds the other half: the row opens the read-only view, and the missing-folder panel replaces the Resume bar. The scope said resume "gives the same state"; this is how: a Resume request is refused with "That folder no longer exists", and the user lands in the same state by opening the session.

### Start in a missing folder is refused before launch

`start_session` and `_resume_target` check the resolved folder with `is_dir` before `deps.terminal_host.start`, raising the existing `InvalidInput` with the text "That folder no longer exists" (frame 7). Change 4 may already add this for the dialog; the first task group checks and only fills a gap.

### Failed-task check

Change 6 renders the failed task with a cross, "Failed" and the final-result error. Frame 8 additionally says a finished or failed task stays in the list until the session ends, even for a session with no folder. The task group checks change 5's list keeps failed tasks and that change 6's opening still works when the session is read-only; if not, it fixes the gap. The new "failed task" requirement is the test of that.

## Design files followed

`TerminalStates.dc.html` frame 8 (header chips, panel text, button, task rows) and frame 7 (the "That folder no longer exists" text); `FlowTerminal.dc.html` (read-only rule). Tablet and phone boards have no missing-folder frame: the tablet shows the same panel above the conversation, and the phone puts the chip in the header's `worktree · model` line, which is a build decision.

Where the issue and the design differ: the issue lists "task failed" as a state to add; the design shows it inside frame 8, so no separate screen is built.

## Risks / Trade-offs

- A deleted folder on a running session may make Claude Code itself error before the next heartbeat. The page then shows Crashed (change 3) and, once `folder_missing` arrives, the panel as well. The panel takes priority over the Resume bar, so the user is never offered a Resume that would be refused.
- A heartbeat tick that reads a network or removable drive that is briefly offline would latch the flag wrongly. Accepted: project folders are local; the user ends the session and resumes.
- Host restart loses the flag and the retained ended session; both are recomputed or gone, as with `ended_by`.

## Open Questions

None that change what is built.

## Findings from the merged code

Read on branch `feat/browser-terminal`, with changes 1 to 10 merged. Where this section and the text above differ, this section wins.

### Real names (task 1.1)

- Worktree: `SessionTarget.worktree` (`terminal_host/sessions.py:139`), sent as `worktree` on the record (`:257`) and the status frame (`:272`). It holds the worktree name, or None for a project. It is not a boolean flag, so `folder_missing` is still new.
- `ended_by`: `Session.ended_by` (`sessions.py:226`), values `ENDED_BY_USER` "user" and `ENDED_BY_CRASH` "crash", else None (`:91-92`). Set in `mark_exited` (`:399-419`), sent on the record, the status frame and the `exit` frame (`server.py:383`).
- Task list: `TaskBook` (`terminal_host/tasks.py`), held as `Session.task_book`, sent as the `tasks` frame (`Session.tasks_frame`, `sessions.py:278`). The Unfinished marker is the field `Task.unfinished` (`tasks.py:51`, sent as `unfinished`), set by `TaskBook.mark_unfinished()` (`tasks.py:125`), which `mark_exited` calls (`sessions.py:414`). It only touches tasks in an active state. Once set, `_apply_status` ignores later updates (`tasks.py:166`).
- Heartbeat: there is no per-session tick. The `heartbeat` frame is sent per connected viewer in `_pump_output` (`server.py:368-375`) when that viewer's queue is idle for `HEARTBEAT_INTERVAL_S` (2 s, `:69`). A session with no viewer never ticks, and a busy session does not tick either.
- Send acknowledgement: the frame `{"type": "sent", "id"}` (`server.py:409-413`), sent after `Session.send(text, message_id)` (`sessions.py:451`) succeeds. Refusals are `error` frames from `_send_error` (`server.py:425`), carrying `id` for a `send`. The web parser is `terminalSocket.ts:101`.
- Inbound frames the read-only rule must refuse: `send`, `set_mode`, `end_task`, applied in `_apply` (`server.py:416-422`); `Session.set_mode` is `sessions.py:498`, `Session.end_task` is `:510`.

### Start in a missing folder (task 1.2)

- Already done by change 4. `_require_folder` (`api/app/services/terminal_service.py:264-268`) raises `InvalidInput("That folder no longer exists.")` with reason `folder_missing` (`FOLDER_MISSING_MESSAGE` at `:90`). `_begin` (`:271-280`) calls it before the host is reached, for both `new` and `continue`, so the "Start in a missing folder is refused before launch" decision needs no new code for `start_session`.
- Gap: `resume_session` (`:297-321`) has its own check at `:315-316` that raises `InvalidInput("the session's folder no longer exists")` with no reason and different text. It then calls `_resume_target` (`:324`), which does not check the folder (it relies on `_begin` for `continue`). The text and the missing reason are the part to fix so Resume returns "That folder no longer exists." with reason `folder_missing`. `session_state` (`:347`) already returns `folder_exists`.
- Changes route: change 9 already returns an unavailable result. `_changes_target` (`:446-455`) gives reason `folder_missing` when the session's `cwd` is gone, and `ChangesReason` includes it (`api/app/schemas/terminals.py:111`). The page type is `TerminalChangesReason` (`web/src/api/types.ts:772`).
- Change 10 already renders it. `ChangesView.tsx:226-231` shows the heading "Files unavailable" and the text for the reason, and `UNAVAILABLE_TEXT.folder_missing` is "The session's folder is gone." (`:33`). Nothing to add there.
- Consequence for the host check: `_changes_target` stats the folder on each changes request, so the Changes tab is right even before the host flag exists.

### Deleted worktree path and the project (task 1.3)

By reading only: `start_targets.containing_target` (`api/app/domain/start_targets.py:117-122`) compares `path_key` strings (normalised, case-folded text) and never touches the disk. A deleted worktree path starts with its project's path plus a backslash, so it matches the project and is also taken by a listed worktree target when one is still offered. The most specific match wins (longest key). The caveat is that `terminal_target_service.list_targets()` builds targets from the disk (`build_targets` skips a repo whose root is missing, and worktrees come from `.git` files on disk), so a deleted worktree is no longer a target of its own and resolves to the project, which is what Start fresh needs. If the project folder is gone too, there is no target and the result is None. The test is written later.

### Gaps to fill

- Host: a per-session periodic check. The heartbeat is per viewer, so the check has to be a new task on the session (or on the manager), or be tied to the viewer pump; the "each heartbeat tick" wording above does not match the merged code.
- Host: no `folder_missing` on the record or status frame, no check at attach (`sessions.py:282`) or at exit (`mark_exited`, `:399`), no refusal of `send`, `set_mode` or `end_task`.
- Backend: `resume_session` error text and reason; the start-fresh route.
- Web: no `folder_missing` in the status parser (`terminalSocket.ts:82-95`) or the types (`types.ts`).
