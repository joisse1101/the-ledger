## Context

Changes 1, 2 and 6 gave the typed status (with `handed-over` defined), the `handovers` table and routes, and `infra/claude_cli.py`. This change fills them in.

## Decisions

**When.** `handover_loop.py` ticks every minute and calls `handover_service.run_due`. A session is due when its live status is `your-turn`, its last change (the later of the registry `updated_at` and its transcript's last write, `LiveSnapshot.last_change`) is at least `handover.after_minutes` old, and it has no failed attempt since that change. At most 3 handovers per tick. A session running a shell, a subagent or a prompt is never `your-turn`, so it is never handed over.

**The call.** `claude -p --model sonnet` through `ClaudeCli.ask(prompt, model="sonnet")`: all user and assistant text of the transcript (each message capped as for checkpoints), the newest 60,000 characters, plus the latest ok checkpoint. The instructions ask for five Markdown sections. The answer is capped at 8,000 characters. No test runs `claude`.

**Saving.** The text goes into `handovers` (the pointer is the memory file name) and into `<projects dir>/<sanitised cwd>/memory/handover-<title slug>-<session id prefix>.md` with front matter (`name`, `description`, `type: project`). A line is appended to that folder's `MEMORY.md` unless the file name is already listed, and existing lines are kept. A memory folder that cannot be written does not lose the handover: the row is saved with an empty pointer and a warning is logged. Tests use the throwaway projects folder only.

**Failure.** A failed run writes one row per session in a new table `handover_failures` (`session_id`, `created_at`, `error`; one row, replaced by a newer failure, cleared by a success). The timer skips a session whose failure is newer than its last change, so a failure does not repeat every minute; only Retry asks again. The card carries `handover_failure` while the session is still `your-turn` and unchanged since the failure, and the card shows the design's "Handover could not be written" state: status stays Your turn, a "Handover failed" chip, the reason and Retry. The Retry endpoint writes at once, ignoring the wait, and answers 409 with the reason when it fails or when the session is not `your-turn`.

**Ended versus Handed over.** Handed over is a live state: it needs the process to be running, idle and unchanged since the handover. It is computed in one place, `session_status.handover_is_current`, used by the live snapshot and by the Timeline. Consequences: (1) when the user sends a prompt the session is Working (precedence), and when it is Your turn again the old handover is no longer current, so it shows Your turn and a new handover is written after the next quiet spell; (2) when the process exits the session is Ended, which the Timeline shows as Completed, even though a handover exists. The handover stays readable on the card ("Read handover") and "Resume from handover" stays available on every card that has a handover, Ended included, because that is the case it is for. Counts and the Handed over filter follow the status, so a session leaves Handed over the moment it ends or changes.

**Resume from handover.** `terminal_service.resume_from_handover` starts a new session (mode `new`) in the folder the old one ran in, taken from the server's records and checked against the offered start targets exactly like Resume (the target's root guards the session). The same folder means the same branch, so `new_worktree` is not used; the body holds only the terminal size. The handover goes in as the first message over an attach connection (`{"type": "send"}`), prefixed with a short instruction to continue from Next step and not to decide open decisions alone. If the message cannot be delivered the session still runs and the response says `seeded: false`. Route: local only, so a remote device gets 403 whatever its token, and the middleware's CSRF header applies.

**Setting.** `handover.after_minutes` (`handover_after_minutes` in the settings file), 5 to 240, default 20, through store, service, router, schema like Quiet. The Settings card has a number field and the plan-usage note.

**MCP fix.** `list_sessions` passes `result.statuses` to `transcript_page_json`, as the route does.

## Risks

Plan usage: a handover sends up to 60,000 characters to Sonnet. Mitigated by the idle wait, the per-tick cap, one handover per quiet spell, and the note in Settings and the wiki. If the registry file's `updatedAt` also changes while a session idles, a handover would stop counting; the 20-minute wait and the transcript time make this unlikely, and is listed as an open question.
