# Design

## Context

See proposal.md for why. Today a separate session host process (`api/app/terminal_host/`) runs each portal session as `claude` in a pseudo-terminal. The backend (`api/app/infra/terminal_host_client.py`) starts the host when needed and sends it control requests. The backend also relays each browser's WebSocket to the host byte for byte (`api/app/routers/terminal_relay.py`). The host outlives backend restarts.

Prompts reach the app through the relay hook, `hooks/ledgerScripts/Relay-PermissionRequest.ps1`. It posts to `POST /api/sessions/{id}/decisions`, a local-only route that holds the request until someone answers in `PendingDecisions`. A portal session is linked to its Live row by matching process trees (`api/app/domain/terminal_link.py`). That matching is needed because continue and resume take the session's id only after starting.

A spike on 2026-12-08 checked the SDK's behaviour (claude-agent-sdk 0.2.190, Claude Code 2.1.337, throwaway sessions):

- `resume=<id>` keeps the id and appends to the same transcript; `fork_session` defaults to False.
- A session started in the interactive CLI can be resumed this way. After `/exit` its registry file (`~/.claude/sessions/<pid>.json`) is gone within about 1.2 s, and after Ctrl+C twice within about 0.6 s.
- When the process is killed mid-turn, the client raises `ProcessError` within 0.1 s. The registry file is left behind. The transcript is intact up to the last written message, and the session resumes.
- `can_use_tool` receives:
  - `AskUserQuestion` with `{questions:[{question, header, options:[{label, description}], multiSelect}]}`. It is answered by allowing with `updated_input = {...input, answers: {<question text>: <label>}}`.
  - `ExitPlanMode` with `{plan, planFilePath}`. Allow approves the plan. Deny with a message keeps the session planning.
- The shell tool may be named `PowerShell` rather than `Bash`. Its input still has `command` and `description`.
- `/compact` keeps the id. `/clear` gives a new id: a `ConversationResetMessage`, a new init and a new transcript.
- The init message's `slash_commands` includes user and plugin commands and skills.

## Goals / Non-Goals

**Goals:**
- One SDK client per portal session inside the existing session host, so sessions still survive backend restarts.
- One prompt store for every prompt, whether it comes from the relay hook or from a portal session.
- Session identity by Claude session id, with no process-tree matching.

**Non-Goals:**
- Changing the ticket, pairing, Origin or Remote mode checks.
- Running SDK sessions inside the backend process.
- Showing a diff (the Changes tab) or the wide-screen layouts. Both are later changes.

## Decisions

### 1. The session host keeps the processes, and holds SDK clients instead of ptys

`sessions.py` keeps its session table, its start, end and list calls, and its limit check. Each session now owns:
- a `ClaudeSDKClient`, with `cwd` set to the session folder
- `setting_sources=["user","project","local"]`, so the user's global setup loads
- the guard settings file, passed as SDK settings, exactly as `--settings` is today
- `resume=<id>` and `fork_session=False` for continue and resume
- the environment variable `LEDGER_PORTAL_SESSION=1`

`pty_backend.py` and `pywinpty` go.

The alternative was to run the clients in the backend. That was rejected: a backend restart would end every session, which breaks the "keep running" requirement.

### 2. The portal id is stable, and the Claude session id is tracked

The host gives each portal session its own id (a UUID), which is used in URLs and tickets. It records the Claude session id from each init message. It updates the id on a `ConversationResetMessage`, the `/clear` case, and sends the view a `cleared` event.

The Live list links a row to a portal session when their Claude session ids are equal, so `terminal_link.py`'s process-tree matching and `process_tree.parent_pids` go. This keeps a `/clear`ed session in the same view without re-keying URLs.

### 3. The WebSocket carries JSON events, and the relay stays a dumb pipe

Messages from the host to the browser are JSON objects:
- `{type:"event", seq, message}`, where `message` is the SDK message as `dataclasses.asdict` plus a `kind` field
- `{type:"status", state, claude_session_id, permission_mode, slash_commands}`
- `{type:"cleared", claude_session_id}`
- `{type:"closed", reason}`, which is unchanged

Messages from the browser to the host:
- `{type:"send", text}`, capped at 100 KB and refused with an `error` event when larger
- `{type:"interrupt"}`
- `{type:"set_mode", mode}`

`terminal_relay.py` keeps relaying frames unchanged. The host checks every inbound frame against a small schema and drops anything else with an `error` event. That keeps the backend free of SDK knowledge.

Answers to prompts do not travel on the WebSocket. Decision 4 covers them.

### 4. `can_use_tool` registers with the backend's prompt store

The host's `can_use_tool` posts `{tool_name, tool_input}` to the existing `POST /api/sessions/{claude_session_id}/decisions`. The host is local, so `is_local` passes. The route holds the request until someone answers, through the existing answer route or by auto-approve. The host maps the answer:
- `allow` → `PermissionResultAllow`
- "always allow" → allow with the suggested rule in `updated_permissions`
- `deny` → `PermissionResultDeny(message)`
- `AskUserQuestion` → allow with `answers` keyed by question text
- `ExitPlanMode` → allow, or deny with the user's note

`PendingDecisions` gets a `portal` flag on a prompt. A portal prompt is exempt from the 30-minute maximum age and from the transcript sweep, because a portal session has no terminal dialog to answer it. It is withdrawn when the host cancels the wait: Stop, end or process death.

`Relay-PermissionRequest.ps1` exits without relaying when `LEDGER_PORTAL_SESSION` is set, so each prompt is registered once. The conversation view reads the pending prompt through the existing `GET /api/sessions/{id}/pending-decision` and answers through the existing answer route. The Live list, the widget and the view therefore share one answer path, and whichever answers first wins.

The backend's base URL reaches the host in every control request (start, end, list). The host always holds the current one, even if the backend restarts on a new port.

The alternative was to keep prompts in the host and send them over the WebSocket. That was rejected: the Live list, auto-approve and the Remote gate would then need a second implementation.

### 5. History comes from the transcript, and live turns from the host

`GET /api/terminals/{id}/history?before=<cursor>&limit=200` pages the session's saved conversation through the existing transcript reader that the MCP tools use (`message_service.read_messages`).

The host keeps only the events of the current turn, those since the last `ResultMessage`, and replays them to a viewer that connects. The page merges the two lists by message uuid. Transcripts were 300 to 500 KB even for one-word sessions, so the page never loads a whole transcript.

### 6. The backend applies the one-process rule before it starts anything

`terminal_service` gets `session_state(claude_session_id)`, which returns one of:
- `in_portal` (with the portal id)
- `running_elsewhere`
- `ended`

The answer comes from the live registry. A registry entry whose pid is no longer alive (`pid_is_alive`) counts as ended, which handles the stale file a killed process leaves behind. The host also deletes the registry file of a portal session whose process died, after checking that the pid in the file is the dead one.

`POST /api/terminals/resume` calls `session_state` first:
- `in_portal`: it returns the existing session.
- `running_elsewhere`: it answers 409 with that state.
- `ended`: it starts the resume.

`GET /api/terminals/sessions/{id}/state` returns the same answer plus `folder_exists` and the limit, and the transfer dialog polls it every 2 seconds while open.

Continue finds the folder's most recent session id from the scanned transcripts, then takes the same path. The SDK's `continue_conversation` was rejected, because it picks the session only after starting, too late to apply the rule.

### 7. The session limit is a setting, and the host enforces it

`settings_store` gains `terminal_max_sessions`, an integer from 1 to 10 and 4 when unset. It is validated in `settings_service` like the other numbers. The backend sends `max_running` in every start request. The host refuses when its running count is already at least that number, and checks and inserts under its existing lock.

The host does not read the settings file itself. It must not import the backend's repositories, and the validation would be duplicated. `MAX_RUNNING_SESSIONS` stays only as the default.

### 8. Ending a session

End calls `interrupt()`, then `disconnect()`, then stops the process tree with `taskkill /T /F` if it is still alive after 5 seconds. A child that refuses to stop is logged and does not block. The spike saw one shell-tool child that `taskkill /T` reported as unstoppable, and no process was left running.

### 9. Frontend

`TerminalViewPage` becomes a conversation view with these parts:
- the entry list, with tool cards, permission and question cards and the plan card
- the message box, with the `/` list taken from the `slash_commands` in the status event
- the Stop button and the mode picker

`terminalSocket.ts` parses JSON events. `TerminalTextDialog` and the xterm packages go. The Manage Sessions page gets the Actions column and the transfer dialog, following the `SessionsResume` and `SessionsTransfer` canvas boards. Settings gets the Terminals card.

### 10. Logging

The host and the backend log `op`, the portal id, the Claude session id, the device, the result and the timing. They never log message text, tool input or answers.

## Risks / Trade-offs

- **[Risk]** The answers of a multi-select question are passed as one string. A throwaway session showed that labels joined with ", " are read correctly by Claude. → **Mitigation:** the host joins the chosen labels with ", ".
- **[Risk]** `/clear` changes the session id under a running view. → **Mitigation:** decision 2, plus a spec scenario.
- **[Risk]** A stale registry file could make an ended session look like it is running elsewhere, and block Resume. → **Mitigation:** the pid liveness check in decision 6, plus cleanup by the host.
- **[Risk]** The user's own hooks, such as the Stop hook and the chimes, now run in portal sessions too. → **Mitigation:** none needed. That is the same as a CLI session, and the requirement that the user's global setup is loaded asks for it.
- **[Risk]** SDK updates may change message shapes. → **Mitigation:** pin `claude-agent-sdk` in `requirements.txt`. The page renders unknown message kinds as a plain "unsupported entry" line instead of failing.
- **[Trade-off]** There is no raw-terminal escape hatch, so terminal-only commands (such as `/doctor`) are unavailable in the Ledger. The user runs them in their own terminal.
- **[Risk]** A host from before this change keeps running pty sessions after an upgrade. → **Mitigation:** decision 11.

## Migration Plan

### 11. Protocol version

The host reports `protocol: 2` in its info file and in its list answer. A backend that finds an older host with no running sessions stops it and starts the new one. With running sessions, it refuses new starts with a message asking the user to end them, or to run `Stop-Ledger.ps1` and then `Start-Ledger.ps1`.

**Rollback:** reinstall the previous release. Sessions started through the SDK are ordinary saved conversations, so the old app's resume and the CLI's `claude --resume` both still open them.

## Open Questions

- ~~How the answers of a multi-select question are joined.~~ Answered: the value for the question is one string with the chosen labels joined by ", " (for example `"Apple, Banana"`). In a throwaway session Claude echoed both labels and named the unchosen ones correctly.
