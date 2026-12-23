# Backend: history store

This page explains the durable history database, which keeps transcripts after Claude Code prunes them from disk, and the standalone script that fills it. The term is defined in the [Glossary](../../Glossary.md#history-store).

> Requirements live in `openspec/specs/transcript-history/spec.md`. This page describes how the code meets them, not what it must do.

## The store

### Where it lives

`api/app/repositories/db/` also owns a second, durable store at `history_db_path()`. The file is `history.db` inside the `.history` folder of the data folder, which is `api/.history/history.db` (gitignored) by default. `LEDGER_DATA_DIR` moves it, and the stable copy keeps it under its own data folder, so an upgrade never touches it. See [Data layer](Data-Layer.md). It holds the same `transcripts` table shape as `ledger.db`'s. `_ensure_history_schema()` shares that shape, and also adds the `worktree`, `scratch` and `parent_session_id` columns to an older file. Every existing row starts with an empty `scratch` until it is reconciled.

### The start folder

`transcripts.start_folder` is the folder a session was started in (see [Data layer](Data-Layer.md#the-started-in-folder)). It is `TEXT NOT NULL DEFAULT ''` in both stores. An older `history.db` gains it by an `ALTER TABLE` that ignores only the duplicate column error, so a locked database is not hidden. An existing row starts empty and is filled by the next backup that finds its transcript on disk. A row whose transcript was pruned before that stays empty.

### Lineage

Two additions keep a session's place in the session tree after Claude Code prunes its transcript. Both are additive, so an older `history.db` is upgraded in place and keeps its rows.

- `transcripts.parent_session_id` holds the id of the session that started this one, or NULL.
- The `subagents` table holds one row per subagent, keyed by `(session_id, agent_id)`. Its columns are `parent_agent_id`, `agent_type`, `description`, `model`, `started_at`, `updated_at`, `message_count`, `cost`, `unpriced_models` and `depth`. `depth` may be NULL. `ledger.db` has the same table, rebuilt on every refresh.

The parent id comes from `session-links.jsonl`, which sits in the `.history` folder beside `history.db` (`paths.session_links_path()`). The lineage hook appends one JSON line per link (`child`, `parent`, `at`, `source`), whether or not the ledger is running. `api/app/repositories/db/links.py` reads it on every scan and re-parses it only when its size or modification time changed. The reader applies these rules:

- It skips lines that are not valid JSON or lack a string `child` and `parent`.
- It counts repeated `(child, parent)` records once, and keeps the earliest parent of each child.
- It drops a link from a session to itself.
- `resolve_parents()` drops a link whose parent is in neither the scan nor `history.db`, and a link that would make a session its own ancestor, taking links in file order.

A missing links file means no links.

### It is never wiped

Unlike `ledger.db`, nothing ever wipes this file or its rows. There is no `atexit` hook. There is no delete-and-reinsert in `refresh()`.

## Writing and reading

### Writing

`upsert_history_transcripts()` writes rows with `INSERT ... ON CONFLICT(session_id) DO UPDATE SET ...`. So re-backing-up a still-growing session overwrites its row in place rather than duplicating it.

A scan that finds no start folder keeps the stored `start_folder`.

The same call upserts the session's subagent rows by `(session_id, agent_id)`. The live scan wins, but a scan with no parent link keeps the stored `parent_session_id`, and a subagent whose transcript file is gone stays. So a pruned session keeps its parent and its subagents.

### Reading

`fetch_history_transcripts()` reads every row back, including ones for sessions since pruned from disk.

`fetch_transcripts()` is the one function `load_transcripts()` calls. It merges `ledger.db`'s live rows with `history.db`'s rows by `session_id`. It prefers the live row whenever a session exists in both, since it is the fresher scan.

This merge is the only thing that changed for callers. `claude_transcripts.py`, `overview_stats.py` and `transcript_query.py` need no changes of their own. They already just consume `fetch_transcripts()`'s output.

## The session log

`history.db` also holds the Timeline's tables, made by `connection.ensure_log_schema()`. Only `connect_history()` runs it, so `ledger.db` never has them. They are created with `IF NOT EXISTS`, so an older `history.db` is upgraded in place, and nothing wipes them. Requirements are in `openspec/specs/session-log/spec.md`.

- `checkpoints` holds one summary per row: `session_id`, `created_at`, `summary`, `source` (`ledger` or `session`), `state` (`ok` or `failed`), `through_line` (where the summariser stopped, or NULL) and `error`.
- `handovers` holds `session_id`, `created_at`, `pointer` (where the handover was saved), `text`, `issue_id` (the resume issue the handover made or joined, a real foreign key to `flagged_issues` with `ON DELETE RESTRICT`, null when the issue could not be created) and `message_count` (the transcript's message count when it was written, the baseline for noticing a resume in the same session). The newest row of a session is its handover. A handover is open while it has no issue or its issue is not resolved; `latest_handover` returns that as `open`.
- `issue_events` holds a handover issue's trace, one immutable row per event: `issue_id` (a real foreign key with `ON DELETE RESTRICT`), `kind` (`handover_written`, `resumed`, `linked`, `resolved` or `reopened`), `how` (`ledger`, `session_id`, `prompt`, `hand` or `you`), `session_id` (no foreign key, on purpose; a `CHECK` makes it null for `resolved` and `reopened` and set for the others), `session_title` and `pointer` (copied when the event was written, so the trace still reads after the session is deleted) and `created_at` (UTC). The table is `STRICT`, with the indexes `issue_events_by_issue` and a partial `issue_events_by_session`. `purge_session()` keeps these rows. A handover issue's status is the replay of its events (`api/app/domain/issue_trace.py`, `status_after`), stored in `flagged_issues.status` in the same transaction as each event. Handover issues use no `issue_sessions` rows, so they never count as flags.
- `handover_failures` holds one row per session whose last handover attempt failed: `session_id`, `created_at` and `error`. A newer failure replaces it and a good handover deletes it.
- `flagged_issues` holds `kind` (`issue` or `bookmark`), `title`, `description`, `repo`, `status` (`open`, `handed-over`, `resumed`, `written`, `closed`; a `CHECK` refuses any other value, see [The status check](#the-status-check)), the two timestamps and `issue_url`. An open `bookmark` row with no `issue_url` is only a flag kept from a session card: `list_issues` leaves it out, but it stays linked to its session and counts in the card's flag count.
- `issue_sessions` links an issue to a session, keyed by `(issue_id, session_id)`, with a `role` of `found` or `working`. A repeated link keeps the first.
- `message_flags` holds one flag per message, as evidence that outlives the session: `session_id` (no foreign key, on purpose), the anchor `entry_uuid` plus `block_position` (which message of that transcript entry), `message_index` (a hint: the position with tool activity counted), `role`, `kind` (`text` or `tool_result`), `message_at`, a capped `excerpt` (400 characters, copied when the flag was made, so it still reads after the transcript is gone), `note`, `evidence_note`, a nullable `issue_id` and the two timestamps. `issue_id` is a real foreign key to `flagged_issues` with `ON DELETE RESTRICT`: a flag with no issue is a bookmark. The table is `STRICT`, a message can carry one flag (unique on the anchor and on `(session_id, message_index)`), and its SQL is in `api/app/repositories/message_flag_store.py`. `create_issue_with_flag()` inserts an issue, its `found` link and the flag in one transaction.
- `checkpoint_flags` holds one flag per row of a session's checkpoint history, as evidence that outlives the session: `session_id` and `checkpoint_id` (neither is a foreign key, on purpose: `purge_session()` deletes checkpoints), `row_at` (a null `checkpoint_id` is the Started row; the API's `row_kind` is computed from it), a capped `excerpt` (280 characters, copied when the flag was made), `note` (a `CHECK` keeps it at 140 characters or fewer), `evidence_note`, a nullable `issue_id` (a real foreign key with `ON DELETE RESTRICT`) and the two timestamps. The table is `STRICT`; partial unique indexes allow one flag per checkpoint and one Started flag (`checkpoint_id IS NULL`) per session. Its SQL is in `api/app/repositories/checkpoint_flag_store.py`; `raise_issue()` inserts an open issue, its `found` link and the tag on the flag in one transaction.
- `notes` holds the notes the user wrote by hand: `kind` (`log`, `issue` or `thought`), `text` (a `CHECK` refuses a blank one), an optional `session_id` (no foreign key, so a note outlives its session), a nullable `issue_id` (a real foreign key with `ON DELETE RESTRICT`: the issue a note is tagged to, or, for an Issue note, the issue it made), `next_action`, `remind_at` (the UTC time a reminder is due; Snooze moves it, null means no reminder), `done_at` (set by Done) and the two timestamps. The table is `STRICT`; the partial index `notes_by_remind` covers `remind_at` where `done_at IS NULL`. Its SQL is in `api/app/repositories/note_store.py`; an Issue note inserts its open issue (and a `found` link when it has a session) and the note in one transaction, and undoing it removes that issue too when nothing else refers to it. `purge_session()` leaves notes alone.

The SQL is in `api/app/repositories/session_log_store.py`. Deleting a session purges its log rows: `purge_session()` deletes the session's `checkpoints`, `handovers`, `handover_failures` and `issue_sessions` rows (never its `issue_events`). The flagged issues themselves stay and are only unlinked. `message_flags`, `checkpoint_flags` and `notes` rows are never purged with their session, so a flag and its saved excerpt still show as evidence of its issue after the session is deleted. Deleting a whole project does not purge the log rows; the Timeline starts from transcript rows, so such rows never show. The Timeline read is described in [API routes](API-Routes.md#timeline-and-session-log).

Every connection to either database runs `PRAGMA foreign_keys = ON` (set in `_connect_to`, next to the WAL pragma), so a declared foreign key is enforced. `message_flags.issue_id` and `checkpoint_flags.issue_id` are the only ones so far, and a flag naming an unknown issue is refused with an integrity error.

### The status check

The statuses are listed once, `ISSUE_STATUSES` in `api/app/repositories/db/connection.py`. The service check and the `CHECK` on `flagged_issues.status` are both built from it.

SQLite cannot add a constraint to a table, so an older `history.db` gets the check by a rebuild of `flagged_issues` at its first open. The rebuild runs only while the stored table definition lacks that exact check, so a change to the list rebuilds the table again. It works like this:

- It is one `BEGIN IMMEDIATE` transaction, with foreign keys off around it. A second connection that waited finds the check there and changes nothing.
- Every row is copied with its number. A status outside the list (such as `started`, from a removed action) becomes `open`.
- The table's `sqlite_sequence` value is kept, so a deleted issue's number is not used again.
- A `PRAGMA foreign_key_check` then looks for rows that name a missing issue. Any such row rolls the whole rebuild back, leaving the data as it was, and every later open raises until it is fixed.

The same open drops `issue_portal_starts`, a table that a removed action used.

## Correcting placement rows

`correct_placement_rows()` runs at start from `startup()`, and after every Settings save of either folder list. It reconciles every row's `worktree`, `scratch` and `project`, pruned sessions included, with the configured worktree and scratch folders, in both directions. One pass covers both lists, so the result does not depend on the order they were saved in. It is idempotent.

It applies these rules in order:

- A row filed under a listed worktree folder (its transcript folder's name) keeps its worktree.
- Otherwise, a row filed under a listed scratch folder keeps its scratch run.
- Otherwise, a row whose stored `cwd` is in a worktree or scratch run gains it and its repo's project.
- Otherwise, a row whose folder is no longer listed loses its worktree or scratch run and takes the run's name as its project.

A worktree row stays a worktree row when the scratch list changes, and the reverse.

## Deleting

`delete_transcript_row()` and `delete_transcript_rows_by_project()` purge from both stores. So an explicitly deleted session or project does not reappear on a later merged read.

`transcript_path_for_session()` falls back to `history.db` when a session is not in `ledger.db`. So a history-only session, already pruned from disk and absent from `ledger.db`, is still recognized as known.

`claude_transcripts.delete_transcript()` treats its missing file as "already gone" rather than a failure. The missing file shows up as `unlink()`'s `FileNotFoundError`. It purges whichever store actually has the row.

## `api/backup_history.py`

It is a standalone script, runnable independently of the backend. No server process is needed. It calls `scanner.scan_projects()` and `scan_transcripts()` directly, the same scan `refresh()` itself calls. It upserts the results straight into `history.db`. It skips `ledger.db` entirely.

It is meant to be triggered daily by an OS-level scheduled task. See [Setup and run](../Setup-And-Run.md). So history keeps accumulating even when the app is not running.

It is safe to run repeatedly. The upsert overwrites an unchanged session's row rather than growing it.

Each run also appends to `backup.log`, which sits beside `history.db` (so it moves with the data folder): a `Ledger: Backing up history...` line, then a success or failure line. The scheduled task has no console, so this file is the only record of a run. A failure to write the log never fails the backup.
