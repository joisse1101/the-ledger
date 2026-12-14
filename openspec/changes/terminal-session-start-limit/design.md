# Design: terminal-session-start-limit

## Context

This change makes the limit visible, lets a session start in a chosen permission mode, and makes starting feel immediate. It follows `Terminals.dc.html` (the "New session" dialog), `TerminalsPhone.dc.html` (the New session sheet and mode names) and `TerminalStates.dc.html` frames 6 (limit reached) and 7 (starting and failed start). `FlowTerminal.txt` gives the rules for the limit sentence and its link.

Known from the code: the limit lives in `settings_service.get_terminal_max_sessions()` and is enforced twice, in `terminal_service._start_in` (it passes `max_running` to the host) and in `SessionManager.start` under a lock. `GET /api/terminals/sessions/{id}/state` already carries `running` and `max_running` (`session_state`), but the list response does not. The mode names and the PC-only rule live in `ModePicker.tsx` and `core/terminal_host.py` (`PERMISSION_MODES`, `PC_ONLY_PERMISSION_MODES`). `ClaudeAgentOptions` is built in `SessionManager._launch` without a `permission_mode`, and already passes the bypass flag. Settings has a Terminals section with `id="terminals-heading"` but no fragment target. The host is a separate process, so a new start field must cross its control protocol (`server.py`, `_dispatch`).

## Goals / Non-Goals

Goals: show and enforce the limit in the page, accept a start permission mode end to end, and make start and failed start visible. Non-goals: changing the limit's range or storage, the rail and header layout (changes 1 and 2), and the Resume bar of an ended session (change 3), which only gains a disabled state here.

## Decisions

**The list returns the counts.** The list response becomes `{sessions, running, max_running}`. The page then needs no second request, and both numbers come from the same moment as the rows. `running` is counted by the host's own definition (status running, portal only), the one the refusal uses. The alternative, reusing `resume-state`, needs a session id and polls every two seconds; rejected.

**The Settings link is shown on the PC only.** Reading and saving the limit is refused for any non-local request (`dashboard-settings`, "The session limit applies to new starts and stays local"), so a paired device could not use the link. The brief asks for the link; the design file draws it once without a device. Decision: show it on the PC, and show the sentence alone elsewhere. The link opens `/settings#terminals`; Settings gains that anchor, as a requirement in `dashboard-settings`.

**`permission_mode` is a separate field.** `mode` keeps its meaning (new or continue). Mixing them would give four-by-two combinations in one string and break the existing "Unknown mode refused" rule. The route validates against `PERMISSION_MODES`, refuses `bypassPermissions` when the caller is not `local` (before any process starts), and passes the value to the host as `permission_mode`; the host validates again and sets `ClaudeAgentOptions.permission_mode`. Omitted means `default`. The check sits in the service because `authorize` already knows the caller.

**"Auto-approve" is the existing `bypassPermissions` mode, renamed.** Only the label changes (`ModePicker`, `ModeIcon`, tests); the PC-only rule and the out-of-project guard stay. It is a different thing from the auto-approve switch for relayed prompts (the Live list's per-device switch, which answers permission requests for a paired device). A session mode decides whether Claude asks at all; the switch decides whether a relayed question is answered for the user. Descriptions in the UI keep them apart: the mode says "Nothing asks first. Available on this PC only."

**New session offers new sessions only.** The dialog has no New/Continue selector, as the design shows. The route still accepts `continue`, so existing callers and tests keep working; continuing is Resume.

**The pending row is client state.** Pressing Start closes the dialog, adds a row marked "Starting..." to the page's list, and sends the POST. The server has no pending record, so a reload loses the row; that is acceptable because a start takes seconds. On success the row is replaced by the real row and the conversation opens. On failure the row is removed and the dialog reopens with the same choices and one sentence. Cancel aborts the wait. Because the host may already have created the session, the page ends it when the answer arrives after Cancel (the existing end route). A start in flight counts toward the limit only on the server, so two quick starts can still be refused; the failed-start sentence then shows the limit text.

**Reasons are mapped from the server's answer.** The page shows a known sentence for the folder-gone case (unchecked: what the server answers today when the chosen folder has vanished; the first task group finds out and, if the answer is a generic spawn failure, adds an explicit folder check before the host is called) and for a refused new worktree ("Couldn't make the worktree. That name is taken." when the name exists; other worktree refusals show the server's one sentence). Anything else shows the server message. The server messages already name the problem; no new error codes are added beyond a stable `reason` key if the mapping from text proves fragile (see Risks).

What the start route answers today, read from the code (every error body is `{"detail": <message>}`; `STATUS_BY_ERROR` in `routers/errors.py:18`):

- A vanished folder: 500, `could not start Claude Code: could not start claude: Working directory does not exist: <path>`. There is no explicit folder-exists check before the host is called: `terminal_service.start_session` (`terminal_service.py:182`) and `_start_in` (`:306`) never test the path, and `resolve_target` only checks that the id is an offered target. The message comes from the SDK: `SubprocessCLITransport.connect` raises `CLIConnectionError("Working directory does not exist: ...")` on a `FileNotFoundError` (`subprocess_cli.py:947-954`); `SessionManager._launch` (`terminal_host/sessions.py:571-580`) wraps any `ClaudeSDKError` or `OSError` as `SpawnFailedError`; the host replies `spawn_failed` (`server.py:273`); `_host_errors` makes it `OperationFailed` (`terminal_service.py:95-96`). It is the generic spawn failure, and it shares status 500 with every other spawn failure, so a page cannot tell it apart without matching text. Task 2.5 therefore does need an explicit `Path(path).is_dir()` check in the service, before the host is called, raising a case with the `folder_missing` reason. (On Windows the failure may surface as another `OSError`, giving `Failed to start Claude Code: ...` instead; either way it is a 500 spawn failure.)
- A taken worktree name: 409, `the folder <path> already exists` (`terminal_target_service.py:55-56`, a `Conflict`). A taken branch name is also 409, `the branch <type>/<name> already exists` (`:67-68`). Other worktree refusals: 422 for an invalid name or an unrecognised worktree folder, 404 for an unknown project, 500 `git could not create the worktree: ...`. If the worktree was made but the session then fails, the message gains ` The new worktree was kept at <path>.` (`terminal_service.py:199-202`).
- The limit: 409, `<running> of <max> portal sessions are running. The limit is set in Settings, under Terminals.` (`_limit_message`, `terminal_service.py:80-84`, raised at `:318-320`). The host itself refuses first with `SessionLimitError("<n> portal sessions already run")` (`sessions.py:539-544`, reply `limit` at `server.py:269`), which the service rewrites into the sentence above.

**Start permission mode at connect time (checked against `claude-agent-sdk` 0.2.190, the pinned version, with mocks only).** `ClaudeAgentOptions.permission_mode` is typed `PermissionMode`, which includes `default`, `acceptEdits`, `plan` and `bypassPermissions` (`types.py:25-27, 2484`), and the transport sends it as `--permission-mode=<value>` (`subprocess_cli.py:663-665`). Building the command with the options `_launch` already uses (including `extra_args={"allow-dangerously-skip-permissions": None}`) showed each of the four modes next to `--allow-dangerously-skip-permissions`. So no fallback is needed: set `permission_mode` in `ClaudeAgentOptions` at connect, with `set_permission_mode` kept for changes during a session. One consequence: with `bypassPermissions` the SDK warns that `can_use_tool` is not called (`types.py:2325-2331`), which is expected since nothing asks first. Not checked, because it needs a real Claude process: that the CLI itself accepts `--permission-mode=bypassPermissions` together with the allow flag.

**Resume is disabled, not hidden.** A disabled control with a reason is findable, and matches the folder-gone rule already used. The reason sentence is the limit sentence. Where two reasons apply, the folder-gone one wins because ending a session does not fix it.

## Risks / Trade-offs

Mapping the failed-start reason from message text is brittle. The mitigation is a task that adds a short stable `reason` field (`folder_missing`, `worktree_exists`, `limit`) to the error body for these three cases, with the text kept as the fallback; the page maps from the field.

Cancel after the server has created the session ends a session the user might have wanted. This is the meaning of Cancel, and the list shows no stray session.

The limit shown on a stale page can be out of date. The server still refuses, and the refusal is shown as the failed-start sentence.

## Departures from the design

The Settings link is absent on a paired device (see above). The design shows one limit screen without a device; the limit cannot be changed from a device, so a link there would lead to a refusal.

## Open Questions

None that change the specs or the tasks.
