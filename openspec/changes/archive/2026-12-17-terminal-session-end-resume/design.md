## Context

This change decides how a terminal session ends and what the page shows afterwards. See proposal.md for why. The facts below were read from the code and are known, not assumed.

The session host (`api/app/terminal_host/sessions.py`) marks a session exited in `Session.mark_exited(code, now)`. A session the user ends goes through `SessionManager.end`, which sets `session.ending` and runs `_shut_down` (interrupt, disconnect, then a process-tree kill after a grace time). When the SDK reader fails, `_read_messages` reads `exit_code` from the error (1 when missing) and the reader treats `ending` as exit code 0. The record, the status frame and the final `exit` frame carry `exit_code` and `ended_at` today, and nothing says whether the user or a crash caused the end. The page shows a Stop button (`SessionDock.tsx`, sending an `interrupt` frame), a one-line notice for an exited session and a disabled message box. The status words are Waiting for you, Working, Idle and Ended (`StatusDot.tsx`, `terminalRows.ts`). An exited host session is kept for `EXITED_RETENTION_SECONDS` (600 s, `api/app/core/terminal_host.py`). Resume already exists through `useResumeFlow` (`web/src/components/sessions/ResumeDialog.tsx`), which resumes by Claude session id and navigates to the new portal session.

The designs followed: `FlowTerminal` "Session ended or crashed" and "Status"; `TerminalStates` frames 2 (ended) and 3 (crashed); the "End this session?" dialog in `Terminals`, `SessionTablet` and `TerminalPhone`; the Resume bar with "Open in Manage Sessions" in `Terminals` and `SessionTablet`, and with Resume alone in `TerminalPhone`.

## Goals / Non-Goals

Goals: remove Stop, give "End session" one confirmed path, tell a user end from a crash, and show Ended and Crashed with a Resume bar. Non-goals: interrupting a single turn, the task "Unfinished" marking (change 5), the missing-folder state (change 11), the limit on Resume (change 4).

## Decisions

### Stop and the `interrupt` frame are removed

The issue's acceptance criterion says there is no Stop control anywhere, and the design says a turn is ended only by "End session". So the button, the hook's `interrupt` function, the `interrupt` inbound frame in the host's `parse_inbound`, the relay's mention of it and `Session.interrupt` are deleted. The host keeps `client.interrupt` as the first step of `_shut_down`, because that is how Claude Code is asked to stop before the disconnect. A viewer that still sends the frame gets the existing "unknown frame" error. The alternative, keeping the frame without a button, leaves an unused way in that the spec would still have to describe, so it is not chosen.

### `ended_by` is `user`, `crash` or nothing

The host derives it where the end is already decided. `ending` set means `user`. Otherwise a nonzero exit code means `crash`. Otherwise (the process closed on its own with code 0) there is no value, and the page shows the normal Ended screen with "exit code 0". The brief names two values; a clean self-exit is neither, so it stays empty rather than inventing a third value. One case blurs this: if the process dies by itself while a user end is already in progress, `ending` wins and the session reads as ended by the user. That is accepted because the user did ask for the end. Stop-Ledger shutting the host also goes through `end`, so those sessions read "You ended it", which is accepted but is not quite true.

What the SDK reports for a killed CLI process was read in `claude_agent_sdk/_internal/transport/subprocess_cli.py` (the end of the stdout reader). After the stream ends it awaits the process and, for any return code other than 0, raises `ProcessError(exit_code=returncode)`; if the wait itself fails the code is -1. A killed process therefore reports a nonzero code (a negative signal number on POSIX, a nonzero code on Windows), and `_read_messages` keeps it, because it reads `getattr(err, "exit_code", None) or 1` and a negative number is truthy. A missing code still falls back to 1. Either way a kill counts as a crash. Only a clean return code 0 ends the stream without an error, which is the case that has no `ended_by`.

The value lives only on the in-memory exited session, so it is lost when the session is purged after 600 s or the host restarts. That matches the existing retention rule; the page of a purged session is already unavailable. `ended_by` joins `exit_code` and `ended_at` in the record, in `status_frame()` and in the `exit` frame. Additive fields keep older clients working, since the web parser ignores unknown keys.

### The crashed tool is recorded by the host

A reconnecting viewer only replays the current turn's events (`_turn_events`), and a crash can happen with no viewer attached. So at the moment of a crash the host scans `_turn_events` for the last `tool_use` block that has no matching `tool_result` and stores `{tool_use_id, name, summary}`. The summary is the Bash command, cut to a fixed length (`CRASH_SUMMARY_MAX = 80` characters), or else the tool name. "Show the last error" then scrolls to that tool's card in the conversation and opens it, using the tool id; the card already shows the result when there is one. The link is hidden when no tool was running, as the brief decided. The alternative of the host copying the tool's result text duplicates data the page already holds, so it is not chosen. The tool summary can hold a command, so it is never logged; the existing `terminal.process_error` event is unchanged.

### The ended page replaces the message box

When the connection reports an exit, `SessionDock` renders a Resume bar instead of `MessageBox`, as the design says ("replaced, not disabled"). The bar's Resume calls the existing resume flow with the session's Claude session id, so the one-process rule, the limit refusal and the folder checks are not duplicated. On wide screens the bar adds "Open in Manage Sessions" (a link to `/sessions`). On a phone it is omitted because the Manage Sessions page is not on a phone (`desktopOnly` in `Nav.tsx`), which matches `TerminalPhone`. The page keeps the history and the live log read-only.

### Status words and shapes

`SessionStatus` gains `crashed`, and `StatusDot` gets a warning-triangle shape. `statusOf` in `terminalRows.ts` returns `crashed` for an exited row whose `ended_by` is `crash`. The words are a fixed set of five, so the existing `STATUS_WORD` record stays the one place for the text.

### End session in the status row

The button is quiet (not primary) and sits where Stop was. It opens `ConfirmDialog` with the design text. The list page already ends sessions through `useEndTerminal` and `DELETE /api/terminals/{id}`; the page reuses that mutation. A phone shows the same question as a bottom sheet; whether `ConfirmDialog` can render as a sheet is checked in the first task of the frontend group and a sheet variant is added if not. After the request succeeds the page stays open and the host's exit frame moves it to Ended.

### The remote-session-control wording

The requirement "A portal session's prompt waits until answered" said a prompt is withdrawn when the session "ends or is stopped" and had a scenario about tapping Stop. Both are rewritten around ending the session, which already withdraws prompts through `cancel_decisions()` in `mark_exited`.

## Risks / Trade-offs

[No way to interrupt a single turn] A user whose session is on a wrong or long turn cannot stop only that turn. The only exit is "End session", then Resume, which keeps the conversation but drops the running turn and any pending tool. This is a known consequence of the issue's criterion. It can be revisited later (for example Esc) in its own change.

[A crash with exit code 0 reads as a normal end] If the SDK reports no error code, a process that was killed could look clean. The first task checks which exit code the SDK reports for a killed process, and the fallback is already built in: a missing code is treated as 1 (as `_read_messages` does today).

[`ended_by` is lost after retention] Handled by the retention rule above; no persistence is added because a purged session is not shown.

[The list dialog and the page dialog can drift] The list page keeps its own wording ("X will stop, along with every process..."), which the layout change may rewrite. The page uses the design wording; the list wording is not edited here.

## Open Questions

None that change the specs. What exit code the SDK gives for a killed process is the verification task, with its fallback stated above.

## Departures from the design

The design's ended bar reads "This session has ended." on the desktop and tablet boards; the phone board shows Resume alone. This change follows that split. The design's header line "main · Ended 14:32, exit code 0" assumes the header from terminal-session-header; this change only fills the text after the branch.
