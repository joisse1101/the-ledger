## Context

`history.db` is durable; `ledger.db` is dropped and rebuilt each start. `connect_history()` runs `ensure_history_schema`, which `ledger.db` shares (its transcripts table shape), so new tables must not go in that function or `ledger.db` would get them too. Change 1 already gives every live session a typed status.

## Goals / Non-Goals

**Goals:** durable storage; a Timeline read API; write functions with tests that changes 5 to 9 call.

**Non-Goals:** any UI; the summariser (change 6), the handover writer (7), the flag dialog and Issues view (9), MCP tools, the progress report (8).

## Decisions

**Schema in a new `ensure_log_schema`, run only by `connect_history`.** `connect_history` ensures both schemas. Tables, all `CREATE TABLE IF NOT EXISTS`:
- `checkpoints(id INTEGER PK AUTOINCREMENT, session_id, created_at, summary, source, state, through_line, error)`. `source` is `ledger` or `session`; `state` is `ok` or `failed` (the "summary failed" card state); `through_line` is where the summariser stopped in the transcript (NULL for a session's own note).
- `handovers(id INTEGER PK AUTOINCREMENT, session_id, created_at, pointer, text)`. `pointer` is the saved memory file path; `text` is the handover. The latest row of a session is its handover.
- `flagged_issues(id INTEGER PK AUTOINCREMENT, kind, title, description, repo, status, created_at, updated_at, issue_url)`. `kind` is `issue` or `bookmark`; `status` is `open`, `started`, `written` or `closed`; `repo` and `issue_url` are free text, empty by default.
- `issue_sessions(issue_id, session_id, role, linked_at, PRIMARY KEY(issue_id, session_id))`. `role` is `found` (where it was found) or `working` (a session carrying it).
Indexes on `checkpoints(session_id, created_at)`, `handovers(session_id, created_at)` and `issue_sessions(session_id)`. Nothing is deleted when a transcript is deleted; the Timeline is driven by transcript rows, so orphans never show.

**Layering.** `repositories/session_log_store.py` does the SQL and returns dicts. `domain/timeline.py` holds pure functions: range and month windows, the status filter, card assembly and counts. `services/session_log_service.py` joins transcripts (`queries.fetch_transcripts`), live items (`deps.live.get()`) and the store. Routers stay thin.

**Which sessions are on the Timeline.** Every transcript row (live and `history.db`) whose `updated_at` falls in the window. Default range is `week`. `range` is `day`, `week` or `month` (24 h, 7 d, 30 d before now); `months` (repeatable, `YYYY-MM`, UTC) replaces `range` when given. Windows use `updated_at` because the Timeline sorts by newest activity. Cards are sorted newest activity first.

**Status of a card.** A live session takes its typed status from `deps.live.get()` (status, label, `quiet_minutes`); `your-turn` becomes `handed-over` when a handover exists. A session not live is `ended`. A not-live session with a handover stays `ended` (the card still shows the handover). Status filters: `ongoing` is every status except `ended` and `handed-over`; `completed` is `ended`; `handed-over` is `handed-over`; `all` is no filter. Issue #147 and the brief call both Ended and Handed over "completed work" for the progress report; that is change 8's question, the Timeline filter keeps the issue's three separate values.

**Flag count.** The number of issues linked to the session, in any role, whose status is not `closed`.

**Card shape.** `session_id`, `title`, `project`, `git_branch`, `worktree`, `started_at`, `updated_at`, `why` (the first prompt), `status`, `status_label`, `quiet_minutes`, `latest_checkpoint` (`id`, `created_at`, `summary`, `state`, `source` or null), `checkpoint_count`, `flag_count`, `handover` (`created_at`, `pointer` or null). The response is `{cards, counts, range, months}`; `counts` is per status over the cards that pass every filter except status, so the summary strip stays whole while a status is selected.

**Writes are loopback only.** The write routes check `is_local`, like delete routes: a remote device with a token never changes the log. Services have no such check, so later changes call them directly. Validation errors raise `InvalidInput`; an unknown session raises `NotFound`. A checkpoint or handover needs a session known to the transcripts (live or stored); an issue's linked sessions are validated the same way.

**Routes.** `GET /api/timeline`; `GET`/`POST /api/sessions/{id}/checkpoints`; `GET`/`POST /api/sessions/{id}/handover` (GET returns the latest or 404); `GET`/`POST /api/issues`; `POST /api/issues/{id}/sessions`; `PATCH /api/issues/{id}` (status, issue_url). `GET /api/issues` lists newest first with `found_in` and `sessions`, filterable by `status` and `session_id`.

## Risks / Trade-offs

- A large history makes a month window heavy. The reads are SQLite plus one live snapshot, and the default is a week; acceptable.
- Not deleting log rows with a session leaves orphans in `history.db`. They are small text and invisible; a purge can come with the deletion rules of a later change.
- Ended-with-handover shows as Ended, not Handed over; change 7 may refine it when it writes handovers.

## Open Questions

None blocking.
