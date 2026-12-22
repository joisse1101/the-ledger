# Design

## Context

See proposal.md for why. All paths are under `api/app/`.

- `history.db` is a system of record for the session log. Its `transcripts` table is a cache of Claude Code's transcript files that also outlives them.
- Five tables hold a foreign key to `flagged_issues` with `ON DELETE RESTRICT`: `handovers`, `message_flags`, `checkpoint_flags`, `notes` and `issue_events`. Every connection turns foreign keys on.
- The schema code in `repositories/db/connection.py` runs on every connection, from several threads and also from the backup script.
- `paths.started_in_folder` already finds the start folder from the last folder, by walking up to the parent that matches the transcript's folder name. It returns nothing when the session left that tree.
- `_folder_facts` in `services/session_log_service.py` passes the last folder, not the start folder, to a handover issue's view.

## Goals / Non-Goals

**Goals:**

- One list of issue statuses feeds both the service check and the database check.
- An upgrade either completes or leaves the file as it was.

**Non-Goals:**

- Making `flagged_issues` `STRICT`, adding a check on its `kind`, or adding a foreign key to `issue_sessions`. The data model rules would ask for them, but issue 170 does not, and each adds a way for the upgrade to fail on old data.
- Changing which project memory folder a handover is saved in. It also uses the last folder, but the resume prompt carries the full file path. The real run records where the file lands.

## Decisions

**Rebuild `flagged_issues` to add the CHECK.** SQLite cannot add a constraint to an existing table. Triggers would avoid the rebuild, but they are a second mechanism next to the CHECK that the neighbouring event-kind column uses.

The status tuple moves to `connection.py`, and `session_log_store.ISSUE_STATUSES` refers to it. The table definition is built from the tuple, and the upgrade runs only when the stored definition lacks that exact CHECK clause, so the usual connection costs one read of `sqlite_master`.

The upgrade runs each statement with `conn.execute`, never `executescript`, which commits the open transaction. It runs in this order:

1. Commit any open transaction, then turn foreign keys off, which SQLite ignores inside a transaction.
2. `BEGIN IMMEDIATE`, and test again, so that a second thread that waited changes nothing.
3. Save the table's `sqlite_sequence` value.
4. Create the new table, and copy every row with any status outside the tuple written as `open`.
5. Drop the old table and rename the new one to `flagged_issues`.
6. If a value was saved, delete the table's `sqlite_sequence` row and insert the saved value, or the larger copied id, so that a deleted issue's number is not used again. An `UPDATE` would miss when no issue was left to copy, because there is then no row.
7. Run `PRAGMA foreign_key_check`, and roll back on a row whose `parent` column is `flagged_issues`.
8. Commit.

Every way out, including the early one in step 2 and an error, ends the transaction first and then turns foreign keys on again in a `finally`, because SQLite ignores that setting inside a transaction.

The new upgrade replaces the separate `UPDATE` from `started` to `open`.

**Drop the old table at every open.** `DROP TABLE IF EXISTS issue_portal_starts` needs no version marker. This line and the test that builds an older store are the only places the name stays, so the issue's "grep finds nothing" holds everywhere else in code, wiki and current specs. Archived OpenSpec changes are history and stay as they are.

**Store the start folder in a new column.** `transcripts.start_folder TEXT NOT NULL DEFAULT ''` is added to both stores. Its `ALTER TABLE` ignores only the duplicate column error, not every `OperationalError` as the older transcript columns do, so that a locked database is not hidden. The scanner fills it with the first result of `started_in_folder` over the transcript's folders in order. Matching the transcript's folder name is the right test, because that is where `claude --resume` looks; the very first folder in a file is not always that one.

`ClaudeTranscript.folder` returns the column, and falls back to today's derivation when it is empty. The history upsert keeps a stored value when a scan finds none, with `COALESCE(NULLIF(excluded.start_folder, ''), transcripts.start_folder)`, since the empty value is not `NULL`. Reading the file when a list is built was rejected, because it costs one read per row and fails for a pruned transcript.

**One source for the folder on the API.** `_session_facts` uses `ClaudeTranscript.folder` and `folder_exists`. A live session with no transcript yet keeps using the folder the registry reports.

**The real run uses throwaway everything.** The backend runs with `LEDGER_DATA_DIR` set to a new folder under `.scratch/`, and the actions are used only on a mock session started in a private throwaway repo cloned under `.scratch/`. A fresh data folder is used instead of a copy of the real one, so that no real history is involved; the upgrade is covered by tests on a mock older store. The user creates or approves the repo, and confirms before `gh issue create` runs.

## Risks / Trade-offs

- A failed upgrade raises on every open, so the app does not work until it is fixed. → The rollback leaves the data unchanged, and the error is visible at startup.
- An older store that already holds a link to a missing issue fails the check in step 7. → Foreign keys have been on since those links were first possible and they restrict deletes, so none is expected.
- A version older than this change writes `started` when it starts a session, which the new check refuses. → Only a checkout that shares the data folder could do this, and the action no longer exists after PR #169.
- The CHECK makes a future status change rebuild the table again. → The same code does it, because the test compares the whole clause.
- A transcript that was pruned before this change keeps an empty start folder. → `claude --resume` cannot open it anyway.

## Migration Plan

The upgrade runs at the first open of `history.db`, with no step for the user. To roll back, run the older version: it ignores the new column, creates the dropped table again and reads the constrained table normally.

## Open Questions

- What the real `claude` and `gh` do differently from the fakes is unknown until the run. A difference that changes a requirement gets its own spec delta before it is fixed.
