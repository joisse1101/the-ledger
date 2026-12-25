# Design

## Context

See proposal.md for why. What shapes the approach:

- `history.db` is the system of record. `follow_ups.issue_url` holds one link. The schema is made in `api/app/repositories/db/connection.py` on every connection, with no version number: an upgrade looks at the tables.
- `follow_up_upgrade.py` turns a store from before follow-ups into the current shape. It calls `_create_log_tables`, so it always builds the newest tables, and it inserts `issue_url` into `follow_ups` itself.
- `gh issue create` can return a link on a GitHub Enterprise server when the project's remote is there, so an older link may have a host other than github.com.
- `note_store._is_untouched` reads `issue_url` to decide whether Undo of a note may delete its follow-up.

## Goals / Non-Goals

**Goals:** one place for linked issues, with the columns the later changes need, so that the table is made once; an upgrade that loses no link.

**Non-Goals:** reading pasted text, removing links, checking a status, new page elements and the new wording of the Continue prompt. These are later changes.

## Decisions

### D1. One table for linked issues

```sql
CREATE TABLE IF NOT EXISTS follow_up_issues (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,  -- also the order they were linked in
    follow_up_id INTEGER NOT NULL REFERENCES follow_ups (id) ON DELETE RESTRICT,
    provider     TEXT NOT NULL CHECK (provider IN ('github', 'gitlab')),
    host         TEXT NOT NULL CHECK (length(host) > 0),       -- lower case, with the port when it has one
    repo_path    TEXT NOT NULL CHECK (length(repo_path) > 0),  -- owner/repo, or a GitLab group path
    issue_number INTEGER NOT NULL CHECK (issue_number > 0),
    issue_status TEXT NOT NULL DEFAULT 'not-checked'
                 CHECK (issue_status IN ('not-checked', 'open', 'closed', 'not-planned')),  -- as last read
    issue_title  TEXT NOT NULL DEFAULT '',           -- as last read; empty until a check returned it
    check_error  TEXT NOT NULL DEFAULT ''
                 CHECK (check_error IN ('', 'not-found', 'no-cli', 'unreachable', 'failed')),  -- why the last check failed
    checked_at   TEXT,                               -- the last saved check, failed or not; null: never checked
    deleted_at   TEXT,                               -- set by Remove, cleared by its Undo
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS follow_up_issues_once ON follow_up_issues
    (follow_up_id, provider, host, repo_path COLLATE NOCASE, issue_number) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS follow_up_issues_by_follow_up ON follow_up_issues (follow_up_id, id);
```

The link itself is not stored, because it follows from the other columns: `https://<host>/<repo_path>/issues/<n>` on GitHub and `https://<host>/<repo_path>/-/issues/<n>` on GitLab. `deleted_at` is there because Remove needs an Undo that brings back the last known status. Status and title are point-in-time copies of what the server said, named as such in the comments.

All columns are made now, although only later changes write some of them, because SQLite cannot change a `CHECK` without rebuilding the table.

The schema review found no breach in this table. It named `follow_ups.status`, which is derived from the events. That column stays, for the reason given in D2 of `follow-ups-data-model`: the lists and counts read it, and each event write stores the replayed status in the same transaction.

Alternative: a JSON list in `follow_ups`. Rejected, because the database could not refuse a duplicate or an unknown status.

### D2. `issue_url` is dropped, not kept beside the table

Two places for one fact would drift apart. The new module `linked_issue_upgrade.py` runs in `ensure_log_schema` after `upgrade_if_older` and only while `follow_ups` has the column `issue_url`. It works as `follow_up_upgrade` does: commit, `BEGIN IMMEDIATE`, look again under the lock, save a copy of the store, make the new table, insert a row per link, `ALTER TABLE follow_ups DROP COLUMN issue_url`, `foreign_key_check` of the new table, commit. Dropping this column was tried on the real table definition with SQLite 3.50.4 and works; the feature needs SQLite 3.35.

`_save_copy` and `_copy_names` move to a small shared module `store_copy.py` that takes the suffix. The new copy is `history.db.before-linked-issues`, numbered as the older copies are.

`follow_up_upgrade.py` writes the link of an older issue straight into `follow_up_issues`, because the `follow_ups` table it creates has no `issue_url` any more. Both upgrades use one helper for "row, or text in the note".

### D3. Reading an older link

`api/app/core/linked_issue.py` has a frozen `IssueRef(provider, host, repo_path, number)` with `url` and `label`, and `from_created_url(url)`, which accepts any https host for `/issues/<n>`. That is wider than what a user may paste (change 2), because these links came from `gh` itself. A link it cannot read goes to the end of the follow-up's note as `GitHub issue: <link>`, and one log record says how many, without the link.

`label` is `owner/repo #12`, with the server in front for any host other than github.com and gitlab.com, as the design files show it.

### D4. What the answers carry

A linked issue is `{id, provider, host, repo, number, url, label, status, title, error, checked_at}`. `follow_up_service._views` loads them for all rows in one query, and the two flag services use the same view. `trace` leaves `title` out, because an issue title is text from other people that a tool would hand to Claude. `trace_text` gets one line per issue with label, link and status.

The user chose to replace `issue_url` rather than keep it beside the list. Both sides change here: `web/src/api/types.ts` gets `LinkedIssue`, and `FollowUp` and the flag fields get `issues`.

### D5. A created issue joins the list

`issue_service._create_and_link` stops refusing a follow-up that has an issue and adds a row through `linked_issue_store.add`. `POST /api/follow-ups/{id}/github-issue` answers `{follow_up, url}`, because the dialog must name the issue it just made and the list may hold others. A created link that cannot be read or saved keeps today's refusal, which names the link.

### D6. What stays as it looks

The trail draws one link per issue where it drew one. `Continued.issue_url` becomes a tuple of links, and the prompt keeps today's sentence once per issue. Changes 5 and 7 replace both.

`note_store._is_untouched` treats a follow-up with any row in `follow_up_issues`, removed ones included, as used, so Undo of a note keeps it.

## Risks / Trade-offs

- [An older version opens the upgraded store and fails on the missing column] → the saved copy is the way back, as for the last upgrade, and the wiki says so.
- [Two starts upgrade at once] → the check is repeated under the write lock.
- [An MCP client still reads `issue_url`] → the user accepted this; the user guide names the change.

## Migration Plan

The upgrade runs at the first open. To go back, stop the Ledger, put `history.db.before-linked-issues` in place of `history.db`, remove its `-wal` and `-shm` files and start the older version. What was saved after the upgrade is lost.
