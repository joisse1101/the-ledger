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

### Edited files

`session_edited_files` holds one row per session and file: `session_id`, `path` (inside the repo) and `last_edited_at` (UTC, or NULL when the transcript line had no time). It is a read model of the transcripts while they exist, and the only record once Claude Code prunes them. `session_id` is not a foreign key, because a refresh writes these rows before the daily backup writes the session's `transcripts` row. Only `history.db` has the table. How the scan finds the files is in [Data layer](Data-Layer.md#edited-files).

Both `refresh()` and the backup write it, so it does not wait for the daily task. Rows are added, or their time moved later, and are never removed while the session exists. A file keeps the letter case it was first stored with, in every session, so on Windows two spellings stay one row and a lookup by path is exact. A session whose transcript was pruned before this was recorded has no rows.

`history.edited_paths(session_id)` returns a session's paths. `history.shared_edits(session_ids)` reads it for the [suggestion](API-Routes.md#the-suggestion): for each of those sessions, every other session that edited one of its files, with the files and when. A path is relative to its repo, so the caller checks the project.

### It is never wiped

Unlike `ledger.db`, nothing wipes this file or its rows; only deleting a session or a project removes them. There is no `atexit` hook. There is no delete-and-reinsert in `refresh()`.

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

`history.db` also holds the Timeline's tables and the follow-ups, made by `connection.ensure_log_schema()`. Only `connect_history()` runs it, so `ledger.db` never has them. Nothing wipes them. Requirements are in `openspec/specs/session-log/spec.md`, and a [follow-up](../../Glossary.md#follow-up) is defined in the Glossary.

### Checkpoints and handovers

`checkpoints` holds one summary per row: `session_id`, `created_at`, `summary`, `source` (`ledger` or `session`), `state` (`ok` or `failed`), `through_line` (where the summariser stopped, or NULL) and `error`.

`handovers` holds `session_id`, `created_at`, `pointer` (where the handover was saved), `text`, `follow_up_id` (its follow-up, null when that could not be made, or when a later handover of the session replaced it before the upgrade) and `message_count` (for `ledger`, the messages in the transcript file when the handover was saved; for `session`, the messages counted once the saving turn has ended or the session is gone; null until then, or when the file could not be read) and `source` (`ledger`, or `session` when the session saved its own handover with `save_handover`). A store made before `source` gets it added on opening, as `ledger`. The newest row of a session is its handover. A handover is open while it has no follow-up or its follow-up is Waiting; `latest_handover` returns that as `open`.

`handover_failures` holds one row per session whose last handover attempt failed: `session_id`, `created_at` and `error`. A newer failure replaces it and a good handover deletes it.

### Follow-ups and their events

`follow_ups` holds one row per thing to come back to: `kind` (`fix-later`, `bookmark` or `handover`), `title`, `note`, `project` (the project name when it was flagged), `status` (`waiting`, `picked-up` or `done`) and the two timestamps. A `CHECK` refuses any other kind or status. The number shown as `FU-<id>` is never reused.

`follow_up_events` holds what happened to each one: `action_id`, `kind` (`flagged`, `handover_written`, `picked_up`, `linked`, `dismissed`, `done` or `reopened`), `how` (`ledger`, `session_id`, `prompt`, `hand` or `you`), `session_id`, `session_title`, `pointer`, `message_count`, `undone_at`, `created_at` and `is_restorable`. A `CHECK` requires a session for every kind but `flagged`, `done` and `reopened`. `session_id` is not a foreign key, so an event outlives its session.

The status is a replay of the events that are not undone. The store is given the rule as a function and writes the result in the same transaction as each event. Undo never deletes a row: it sets `undone_at` on the events of one `action_id`, and undoing a link also marks a later `done`. A `reopened` event can be undone too, while no later reopen counts.

A `dismissed` event is the user's no to a suggested session: it changes no status, and Undo and Restore work on it like on a link.

Restore puts an undone link, pickup or `dismissed` back, with the `done` the same undo took: it clears `undone_at` and the `message_count` the undo set. `is_restorable` says which events that is. It is 1 only on the events the newest undo marked, and recording an event or another undo clears it. A store made before the column gets it added on opening, with 0 everywhere, so its earlier undos cannot be restored. No route answers the column.

### Linked issues

`follow_up_issues` holds the issues a follow-up is linked to, one row each: `follow_up_id`, `provider` (`github` or `gitlab`), `host` (lower case, with the port when it has one), `repo_path`, `issue_number`, `issue_status` (`not-checked`, `open`, `closed` or `not-planned`), `issue_title`, `check_error` (empty, `not-found`, `no-cli`, `unreachable` or `failed`), `checked_at`, `deleted_at` (set when the issue is removed) and the two timestamps. The status and the title are copies of what the server last said. A `CHECK` refuses any other value, and a unique index refuses the same issue twice on one follow-up, in any letter case, among the rows that are not removed.

The link is not stored, because it follows from `provider`, `host`, `repo_path` and `issue_number` (`IssueRef` in `api/app/core/linked_issue.py`). The store is `api/app/repositories/linked_issue_store.py`, which lists a follow-up's issues in the order they were linked. Undo of a note keeps a follow-up that has any row here, a removed one included.

Remove sets `deleted_at` and its Undo clears it, so the row keeps its id, and with it its place in the list and what was last read about the issue. Removed rows stay in the store. The unique index leaves them out, so the same issue can be linked again, and Undo of the older removal is then refused. Neither writes an event, because a follow-up's history says where the work went and a link does not change that.

A check writes its results with `save_results`, all in one transaction and with one `checked_at`. A success writes `issue_status` and `issue_title` and clears `check_error`, while a failure sets `check_error` and keeps both. Either sets the row's `checked_at` and `updated_at`, and `follow_ups.updated_at` stays, because the follow-up itself did not change. A row removed during the check is not written, and a check in which no server was reached writes nothing.

### Flags and notes

Every flag is saved with its follow-up and first event in one transaction, and the user's note goes on the follow-up.

`message_flags` holds one flag per message: the anchor `entry_uuid` plus `block_position`, `message_index` (a hint: the position with tool activity counted), `role`, `kind` (`text` or `tool_result`), `message_at`, a capped `excerpt`, `follow_up_id` and `note`. A message can carry one flag.

`checkpoint_flags` holds one flag per row of a session's checkpoint history: `checkpoint_id` (null for the Started row), `row_at`, a capped `excerpt`, `follow_up_id` and `note`. There is one flag per checkpoint and one Started flag per session.

A flag's own `note` is filled only on flags of an older issue that had several of them.

`notes` holds the notes the user wrote by hand: `kind` (`log` or `thought`), `text` (a blank one is refused), an optional `session_id`, `follow_up_id` (set only on a note that was tagged to an issue before the upgrade), `next_action`, `remind_at` (the UTC time a reminder is due; null means no reminder), `done_at` and the two timestamps.

`note_flags` links a flagged note to its follow-up, one per note. Deleting a note removes the link, and also the follow-up while nothing else has happened to it.

The excerpts, `session_title`, `pointer` and `project` are copies taken at one moment, so they still read after the session is deleted.

### Purging

`purge_session()` deletes a session's `checkpoints`, `handovers` and `handover_failures` rows. Follow-ups, events, flags and notes are never purged with their session. Deleting a whole project does not purge the log rows; the Timeline starts from transcript rows, so such rows never show. The Timeline read is described in [API routes](API-Routes.md#timeline-and-session-log).

The follow-up SQL is in `api/app/repositories/session_log_store.py`, and each flag and note table has its own store beside it. Every connection runs `PRAGMA foreign_keys = ON` (set in `_connect_to`, next to the WAL pragma), so a declared foreign key is enforced.

### The upgrade from issues

A store made before follow-ups is upgraded at its first open, by `api/app/repositories/db/follow_up_upgrade.py`. It runs only while the store has a `flagged_issues` table and no `follow_ups` table, so a second start does nothing.

Before anything changes, the store is copied to `history.db.before-follow-ups` beside it. A copy is never overwritten: a later upgrade of a restored store saves `history.db.before-follow-ups-2`, then `-3`. No new copy is kept when the newest one is already identical. If the copy fails, the upgrade stops and every open raises.

The upgrade is one transaction, so it completes or leaves the older data as it was. Its result is this:

- Each issue becomes a follow-up with the same number.
- An issue with a handover becomes a Handover, a bookmark stays a Bookmark, and any other becomes a Fix later.
- A Handover's title has no "Resume: " in front.
- Links and events of an issue that no longer exists are dropped, and the log says how many.
- A resolved issue is Done, and a status the older app did not know is Waiting.
- A flag with no issue becomes a Waiting Bookmark.
- The latest handover of a session with no issue becomes a Waiting Handover.
- An Issue note becomes a flagged Thought.
- A filed issue's link becomes a linked issue, or goes to the end of the note when it is not the address of an issue.

A row that names a missing issue rolls the whole upgrade back, and every later open raises until it is fixed.

### The upgrade to linked issues

A store whose `follow_ups` still has the column `issue_url` is upgraded at its first open, by `api/app/repositories/db/linked_issue_upgrade.py`, so a second start does nothing. A store from before follow-ups does not pass through it: the upgrade above writes the linked issues itself.

The store is first copied to `history.db.before-linked-issues`, by the same rules as the copy above (`api/app/repositories/db/store_copy.py`). The upgrade is one transaction, checked again under the write lock, so two starts upgrade once. It does this:

- `follow_up_issues` is made.
- Each link becomes a linked issue of the same follow-up, Not checked, dated with the follow-up's last change.
- A link that is not the address of an issue goes to the end of the follow-up's note as `GitHub issue: <link>`, and the log says how many.
- The column `issue_url` is dropped, which needs SQLite 3.35 or newer.

### Going back to an older version

An older version cannot read the upgraded store. To go back, pick the copy that fits it: `history.db.before-linked-issues` for a version with follow-ups and one issue link, `history.db.before-follow-ups` for a version with issues. Stop the Ledger, put the newest copy of that name (the highest number) in place of `history.db` (and remove any `history.db-wal` and `history.db-shm` files), then start the older version. Everything saved after that copy is lost.

## Correcting placement rows

`correct_placement_rows()` runs at start from `startup()`, and after every Settings save of either folder list. It reconciles every row's `worktree`, `scratch` and `project`, pruned sessions included, with the configured worktree and scratch folders, in both directions. One pass covers both lists, so the result does not depend on the order they were saved in. It is idempotent.

It applies these rules in order:

- A row filed under a listed worktree folder (its transcript folder's name) keeps its worktree.
- Otherwise, a row filed under a listed scratch folder keeps its scratch run.
- Otherwise, a row whose stored `cwd` is in a worktree or scratch run gains it and its repo's project.
- Otherwise, a row whose folder is no longer listed loses its worktree or scratch run and takes the run's name as its project.

A worktree row stays a worktree row when the scratch list changes, and the reverse.

## Deleting

`delete_transcript_row()` and `delete_transcript_rows_by_project()` purge from both stores, the edited files included. So an explicitly deleted session or project does not reappear on a later merged read.

`transcript_path_for_session()` falls back to `history.db` when a session is not in `ledger.db`. So a history-only session, already pruned from disk and absent from `ledger.db`, is still recognized as known.

`claude_transcripts.delete_transcript()` treats its missing file as "already gone" rather than a failure. The missing file shows up as `unlink()`'s `FileNotFoundError`. It purges whichever store actually has the row.

## `api/backup_history.py`

It is a standalone script, runnable independently of the backend. No server process is needed. It calls `scanner.scan_projects()` and `scan_transcripts()` directly, the same scan `refresh()` itself calls. It upserts the results straight into `history.db`. It skips `ledger.db` entirely.

It is meant to be triggered daily by an OS-level scheduled task. See [Setup and run](../Setup-And-Run.md). So history keeps accumulating even when the app is not running.

It is safe to run repeatedly. The upsert overwrites an unchanged session's row rather than growing it.

Each run also appends to `backup.log`, which sits beside `history.db` (so it moves with the data folder): a `Ledger: Backing up history...` line, then a success or failure line. The scheduled task has no console, so this file is the only record of a run. A failure to write the log never fails the backup.
