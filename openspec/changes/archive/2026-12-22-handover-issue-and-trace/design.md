## Context

See proposal.md for why. This design assumes the four sibling changes are applied in the worktree, not necessarily committed:
- `remove-terminals-and-pairing`: no portal terminals, a shared copy hook and button (`CopyResumeCommand`), the disabled-when-folder-gone logic.
- `session-and-issue-statuses`: `resolve_status(...)` with a `handover_open` input ("a handover exists" for now), `ISSUE_STATUSES` including `handed-over` and `resumed`, the Issues chips and legend. Its spec already says a handover stops holding a session in Handed over when it is replaced or its issue is resolved; this change supplies that input.
- `claude-on-request`: `after_handover_saved(session_id, handover) -> None`, `issue: null` in the 202 result, an optional extra line in the confirm dialog, `handover_service._write` taking the folder from the transcript.
- `flag-a-message`: the evidence union on `GET /api/issues` (`evidence`, `evidence_count`, `session_deleted`) and `PRAGMA foreign_keys = ON` in `_connect_to` (its D2).

What exists on main that matters: `flagged_issues` (status plain TEXT), `issue_sessions` (one row per session and issue, `INSERT OR IGNORE`, feeds `open_flag_counts`), `handovers` and `purge_session`, which deletes handovers, checkpoints and issue links of a deleted session. The trace today is built in the browser from links (`lib/issues.ts traceEvents`). Headless Ledger runs use a special working folder (`core/headless`, `is_headless_cwd`) and are already dropped from lists. The snapshot refresh (`LiveSnapshot._ensure_fresh`) calls an `_on_refresh` callback with each rebuild; `transcripts` holds `first_prompt` (first 600 characters, markdown-normalised), `started_at`, `updated_at` and `message_count`. Boards: HandoverIssue, HandoverManual, SessionsIssues, SessionDetail in `.scratch/terminal-removal-message-flag-design/`.

## Goals / Non-Goals

**Goals:** one issue that follows paused work; a trace that outlives sessions; resume found without the user telling the Ledger; a tool that reads the trace; Copy resume prompt.

**Non-Goals:** the Claude-call confirmations and estimates (claude-on-request), the status set and chips (statuses), flags and evidence of messages and checkpoints (flag-a-message), automatic closing of an issue, reading handover text through MCP.

## Decisions

### D1. Events table, not `issue_sessions`
One session can appear in a trace many times (handed over, resumed, handed over again), a link must be removable, and `issue_sessions` feeds the flagged count, so a handover issue there would make every handed-over session "flagged". Events are immutable rows (only Remove link deletes one). Alternative: extend `issue_sessions` with more roles and drop its primary key. Rejected: it changes a table other code reads and still cannot order repeated events.

```sql
CREATE TABLE IF NOT EXISTS issue_events (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    issue_id      INTEGER NOT NULL REFERENCES flagged_issues (id) ON DELETE RESTRICT,
    kind          TEXT    NOT NULL CHECK (kind IN ('handover_written', 'resumed', 'linked', 'resolved', 'reopened')),
    how           TEXT    NOT NULL CHECK (how IN ('ledger', 'session_id', 'prompt', 'hand', 'you')),
    session_id    TEXT,                          -- no foreign key: the event outlives the session
    session_title TEXT    NOT NULL DEFAULT '',   -- point in time, reads after the session is deleted
    pointer       TEXT    NOT NULL DEFAULT '',   -- handover file name, point in time (handovers rows are purged)
    created_at    TEXT    NOT NULL,              -- UTC isoformat, as the other log tables
    CHECK ((kind IN ('resolved', 'reopened')) = (session_id IS NULL))
) STRICT;
CREATE INDEX IF NOT EXISTS issue_events_by_issue ON issue_events (issue_id, id);
CREATE INDEX IF NOT EXISTS issue_events_by_session ON issue_events (session_id) WHERE session_id IS NOT NULL;
ALTER TABLE handovers ADD COLUMN issue_id INTEGER REFERENCES flagged_issues (id) ON DELETE RESTRICT;
ALTER TABLE handovers ADD COLUMN message_count INTEGER;  -- point in time: transcript messages when written; null on old rows
CREATE INDEX IF NOT EXISTS handovers_by_issue ON handovers (issue_id);
```
System of record (the user's trace cannot be rebuilt). The `REFERENCES` are enforced only once flag-a-message turns on `PRAGMA foreign_keys`; until then they document intent, and the tests run with the pragma on. `session_id`, `session_title` and `pointer` are set-aside rules for the same reason as flag-a-message's excerpts (point-in-time facts that must read after deletion). The `data-model-reviewer` runs in the foreground after the DDL task. `purge_session` keeps `issue_events` (test) and still deletes `handovers`, which is why the event copies the file name.

### D2. Status from the events
`flagged_issues.status` stays the stored fact (chips and counts are SQL). For a handover issue a pure function replays the events: `handover_written` gives handed-over; `resumed` and `linked` give resumed; `resolved` gives closed; `reopened` returns to the status before the resolve. Every event write (and Remove link) stores the replayed status in the same transaction. Resolved and reopened events are recorded for every issue (base status open or written), so Reopen works everywhere; the trace and `get_issue_trace` events matter for handover issues. This is a derived-but-stored column; it is named for the reviewer and justified by the existing queries on it.

### D3. Creation in one transaction, through the seam
`handover_service` calls `after_handover_saved(session_id, handover)`; this change makes it return `{id, title, status}` or `{error}` and never raise. One store call inserts the issue, the `handover_written` event and sets `handovers.issue_id` in one transaction. The issue's repo is the session's project; its title is "Resume: " plus the session title; the description is short fixed text (no Claude). Which issue: the unresolved handover issue the session belongs to (an event with the session as origin or carrier), otherwise a new one. `POST /api/sessions/{id}/handover/issue` retries creation for the latest handover whose `issue_id` is null and is idempotent. A card's "issue failed" is derived (`issue_id` null on the latest handover), so no new table.

### D4. Detection runs only from the snapshot refresh
Reads must not write: `get_issue_trace` is read-only, remote callers can read, and session-log requires local requests for writes. So the one writer is `issue_trace_service.reconcile()`, wired to the refresh callback of `LiveSnapshot._ensure_fresh`, idempotent and cheap (few Handed over issues). For each, with H its latest handover:
1. Same session id: the transcript's `message_count` is above `H.message_count`, or the session is Working or Needs you in the registry now. Rows with a null `message_count` fall back to `updated_at` later than H plus 60 seconds. Counting messages avoids a false resume from metadata lines Claude Code appends on exit.
2. New session: a transcript that is not H's session, started after H, not a headless run (`is_headless_cwd`), whose `first_prompt` contains the file name or `Ledger issue #<id>`. The event time is its `started_at`.
Both write a `resumed` event and move the issue to Resumed; a later handover re-arms detection. The headless filter matters because Write handover again on a carrier sends a transcript that quotes the prompt. Event time for the same-session case is the detection time (seconds after, while the Ledger runs).
Alternative: reconcile on every read. Rejected (reads would write). Alternative: the SessionStart hook posting to the API. Rejected: needs a hook reinstall and a local-only endpoint for a thing the snapshot already sees.

### D5. Session status input
This change owns `store.open_handover_sessions(ids)`: a session's latest handover is open when it has no issue or its issue is not Resolved. `live_snapshot`, `timeline` and the transcript list call it where `session-and-issue-statuses` left a stub that answers "a handover exists". A new-session resume leaves the original Handed over; a same-session resume shows the running status and goes back to Handed over.

### D6. Trace and "For tools" text
A pure builder returns `trace` (`current_session`, `now_in`, a `hint` when the carrier ended, and `events` with kind, label kind, time, how, session facts, `session_deleted`, `removable`). "Handed over again" is a second `handover_written`. `GET /api/issues` items for handover issues carry `trace` and `found_in` (session of the first handover event); `GET /api/issues/{id}/trace` adds the text. The panel renders the board's text in local time from `trace`; the route and the MCP tool give UTC ISO text from the same builder, and a test checks they hold the same facts. `list_issues(session_id)` also matches events of that session. Handover evidence items are `handover_written` events in flag-a-message's `evidence` shape (kind `handover`, session, time, flagged by "the Ledger", file name, `session_deleted`), merged by time and counted.

### D7. Resume prompt, unique files, links
`handover_service.resume_prompt(...)` is the only place that builds the three lines; it writes the home as `~` and never pastes handover text. Handover files get `-2`, `-3` by counting the session's handovers. Link a live session on a handover issue writes a `linked` event (how `hand`) instead of an `issue_sessions` row; `DELETE /api/issues/{id}/events/{event_id}` deletes only `linked` events; a session that is already the carrier gives 409. `POST /api/issues/{id}/reopen` and `PATCH status closed` append their events.

### D8. Deviations from the boards (approved by the coordinator)
`(Ledger issue #N)` is added to the prompt; Read handover replaces the evidence link "Open handover issue" that points at the page the user is on. Build the carrier's real status in state 2 (the board's Handed over pill is a sample error), the same session id in state 8, unique files for state 4.

### D9. Decisions made while building
- **Data-model review.** `issue_events` has no `updated_at`: its rows are immutable events, so there is nothing to update. The foreign key column is `issue_id`, not `flagged_issue_id`, to match `issue_sessions`, `message_flags`, `checkpoint_flags` and `notes`. The migration loop re-raises every error except "duplicate column name" so a locked database is not hidden.
- **Resume prompt and files.** The prompt and the unique file names live in `services/handover_files.py`, not `handover_service`, because `session_log_service` needs them and may not import `handover_service` (an import cycle).
- **Older handovers are readable.** `GET /api/sessions/{id}/handover?file=<name>` reads the handover saved under that file name, so a Handover evidence item shows its own text, not the session's latest one.
- **Where a resume is noticed.** `LiveSnapshot.add_listener` calls `issue_trace_service.reconcile` after each fresh computation (wired in the `main.py` lifespan). The Ledger's own headless runs are excluded and reads never write.
- **Write handover again on the Issues view** opens the carrier's confirmation from its Timeline card (the month's cards). When the carrier is not in that window the button is off.
- **Session card and issue line.** The card shows "Resume issue: <title> · <status>". It does not say where it was resumed (the card carries only the issue's status, not its trace); the Issues view has the trace.
- **A handover issue later "Filed as issue"** (status written) falls back to its replayed status on the next event; accepted.

### D10. UI review outcome
Fixed after review: the trace row shows the event label first and the date and detail under it; the list card reads "Last carrier" when the issue is not Resumed; the card line reads "Handover issue:"; a disabled Read handover points at its reason. Not changed, by choice: the trace is oldest first in every state (the board lists newest first in state 7 only); today's events show the time only (the weekday and date appear on other days); the resolve hint omits "with a result" because the Ledger does not know the result; the session card keeps the resume actions in the existing resume block and has no Read handover button (the Timeline card has it); Reopen leaves a visible "Reopened" event. States 1, 4, 8 and 9 and the live carrier of state 2 were covered by the component tests, not in the browser (they need a second handover, a resume by id, a live carrier or a deleted folder). The CSS change after the review was not browser-reviewed again.

### D11. Session card and report, second review

The session card's handover issue line now ends with the trace sentence of SessionDetail ("Resumed in <session>. Trace: handover written Tue 15 Dec 03:12, resumed 08:20."), from `handover_trace` on `GET /api/sessions/{id}`, and Read handover sits next to Copy resume prompt on rows, the card and the Timeline card. The progress report marks a handed over line with its badge and "Open resume issue: <title>". The chip reads "Resumes issue: <title>" (SessionsTimeline, TimelineCard, FlowClaudeOnRequest), not HandoverIssue's "Resumes: Resume: <title>".

## Risks / Trade-offs

- [False Resumed from appended metadata] → message count rule, a test with a metadata-only append.
- [User edits the pasted prompt] → two keys (file name, issue number) in the first 600 characters; Link a live session is the fallback. Check the token survives `_normalize_snippet`.
- [Detection lags until a refresh] → refresh runs on every Live or Timeline poll; the trace says found automatically.
- [Foreign keys decorative until flag-a-message's pragma] → apply order, tests with the pragma on.
- [Shared files with the four siblings] → first task checks their state in the worktree and stops if missing; reuse their names (evidence fields, hook, copy hook).
- [Handed over count grows until the user resolves] → by design.
- [Session list needs an issue per row] → one query by session ids over `issue_events_by_session`.

## Migration Plan

`ensure_log_schema` creates the table and adds the columns in place (the existing duplicate-column swallow pattern); no backfill, old handovers have no issue and show only the card's handover. Rollback is to leave the table and columns unused.
