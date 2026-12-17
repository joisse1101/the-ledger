# Backend: history store

This page explains the durable history database, which keeps transcripts after Claude Code prunes them from disk, and the standalone script that fills it. The term is defined in the [Glossary](../Glossary.md#history-store).

> Requirements live in `openspec/specs/transcript-history/spec.md`. This page describes how the code meets them, not what it must do.

## The store

### Where it lives

`api/app/repositories/db/` also owns a second, durable store at `history_db_path()`. The file is `history.db` inside the `.history` folder of the data folder, which is `api/.history/history.db` (gitignored) by default. `LEDGER_DATA_DIR` moves it, and the stable copy keeps it under its own data folder, so an upgrade never touches it. See [Data layer](Data-Layer.md). It holds the same `transcripts` table shape as `ledger.db`'s. `_ensure_history_schema()` shares that shape, and also adds the `worktree`, `scratch` and `parent_session_id` columns to an older file. Every existing row starts with an empty `scratch` until it is reconciled.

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

The same call upserts the session's subagent rows by `(session_id, agent_id)`. The live scan wins, but a scan with no parent link keeps the stored `parent_session_id`, and a subagent whose transcript file is gone stays. So a pruned session keeps its parent and its subagents.

### Reading

`fetch_history_transcripts()` reads every row back, including ones for sessions since pruned from disk.

`fetch_transcripts()` is the one function `load_transcripts()` calls. It merges `ledger.db`'s live rows with `history.db`'s rows by `session_id`. It prefers the live row whenever a session exists in both, since it is the fresher scan.

This merge is the only thing that changed for callers. `claude_transcripts.py`, `overview_stats.py` and `transcript_query.py` need no changes of their own. They already just consume `fetch_transcripts()`'s output.

## The session log

`history.db` also holds five tables for the Timeline, made by `connection.ensure_log_schema()`. Only `connect_history()` runs it, so `ledger.db` never has them. They are created with `IF NOT EXISTS`, so an older `history.db` is upgraded in place, and nothing wipes them. Requirements are in `openspec/specs/session-log/spec.md`.

- `checkpoints` holds one summary per row: `session_id`, `created_at`, `summary`, `source` (`ledger` or `session`), `state` (`ok` or `failed`), `through_line` (where the summariser stopped, or NULL) and `error`.
- `handovers` holds `session_id`, `created_at`, `pointer` (where the handover was saved) and `text`. The newest row of a session is its handover.
- `handover_failures` holds one row per session whose last handover attempt failed: `session_id`, `created_at` and `error`. A newer failure replaces it and a good handover deletes it.
- `flagged_issues` holds `kind` (`issue` or `bookmark`), `title`, `description`, `repo`, `status` (`open`, `started`, `written`, `closed`), the two timestamps and `issue_url`.
- `issue_sessions` links an issue to a session, keyed by `(issue_id, session_id)`, with a `role` of `found` or `working`. A repeated link keeps the first.
- `issue_portal_starts` holds `(issue_id, portal_id)` for a session started from an issue whose Claude session id was not known yet. `GET /api/issues` turns each into an `issue_sessions` link (role `working`) once the host knows the id, then deletes the row.

The SQL is in `api/app/repositories/session_log_store.py`. Deleting a session purges its log rows: `purge_session()` deletes the session's `checkpoints`, `handovers`, `handover_failures` and `issue_sessions` rows, and any `issue_portal_starts` row whose `portal_id` is that session's id. The flagged issues themselves stay and are only unlinked. Deleting a whole project does not purge the log rows; the Timeline starts from transcript rows, so such rows never show. The Timeline read is described in [API routes](API-Routes.md#timeline-and-session-log).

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

It is meant to be triggered daily by an OS-level scheduled task. See [Setup and run](../Contributing/Setup-And-Run.md). So history keeps accumulating even when the app is not running.

It is safe to run repeatedly. The upsert overwrites an unchanged session's row rather than growing it.

Each run also appends to `backup.log`, which sits beside `history.db` (so it moves with the data folder): a `Ledger: Backing up history...` line, then a success or failure line. The scheduled task has no console, so this file is the only record of a run. A failure to write the log never fails the backup.
