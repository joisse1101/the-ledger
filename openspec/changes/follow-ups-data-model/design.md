# Design

## Context

See proposal.md for why. What exists and shapes the approach:

- `history.db` is the system of record. `flagged_issues` holds issues and bookmarks; `message_flags`, `checkpoint_flags`, `notes`, `handovers` and `issue_events` point at it through `issue_id`; `issue_sessions` links sessions by role.
- The schema is made in `api/app/repositories/db/connection.py` on every connection. There is no version number: each upgrade looks at the tables. `_add_issue_status_check` already shows the safe pattern: foreign keys off outside the transaction, `BEGIN IMMEDIATE`, look again, rebuild, `foreign_key_check`.
- `domain/issue_trace.py` replays events into a status. `issue_trace_service.reconcile` runs as a listener of the live snapshot in `main.py` and is the only automatic writer.
- `_same_session_resumed` treats a session that runs a turn now as resumed. An undone or reopened handover would be closed again on the next refresh.

## Goals / Non-Goals

**Goals:** one table and one event history for all three kinds; an upgrade that either completes or changes nothing; undo that holds.

**Non-Goals:** the new page, dialogs and suggestions (later changes). The page keeps its Issues layout here. Reading the new store with an older app version is not supported.

## Decisions

### D1. New tables, and the old ones are dropped

```sql
CREATE TABLE follow_ups (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,   -- shown as FU-<id>; AUTOINCREMENT: a number is never reused
    kind       TEXT NOT NULL CHECK (kind IN ('fix-later', 'bookmark', 'handover')),
    title      TEXT NOT NULL CHECK (length(trim(title)) > 0),
    note       TEXT NOT NULL DEFAULT '',
    project    TEXT NOT NULL DEFAULT '',            -- point in time: the project name when flagged
    status     TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'picked-up', 'done')),
    issue_url  TEXT NOT NULL DEFAULT '',            -- the GitHub issue, when one was created
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE follow_up_events (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    follow_up_id  INTEGER NOT NULL REFERENCES follow_ups (id) ON DELETE RESTRICT,
    action_id     TEXT NOT NULL,                    -- one user action or one detection; Undo takes back a whole action
    kind          TEXT NOT NULL CHECK (kind IN
                    ('flagged', 'handover_written', 'picked_up', 'linked', 'dismissed', 'done', 'reopened')),
    how           TEXT NOT NULL CHECK (how IN ('ledger', 'session_id', 'prompt', 'hand', 'you')),
    session_id    TEXT,                             -- no foreign key: the event outlives the session
    session_title TEXT NOT NULL DEFAULT '',         -- point in time: reads after the session is deleted
    pointer       TEXT NOT NULL DEFAULT '',         -- handover file name, point in time
    message_count INTEGER,                          -- the handover session's messages at a reopen or an undo; null: unknown
    undone_at     TEXT,                             -- set by Undo; an undone event no longer counts for the status
    created_at    TEXT NOT NULL,
    CHECK (kind IN ('flagged', 'done', 'reopened') OR session_id IS NOT NULL)
) STRICT;
CREATE INDEX follow_up_events_by_follow_up ON follow_up_events (follow_up_id, id);
CREATE INDEX follow_up_events_by_session ON follow_up_events (session_id) WHERE session_id IS NOT NULL;
CREATE INDEX follow_up_events_by_action ON follow_up_events (action_id);

CREATE TABLE note_flags (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    note_id      INTEGER NOT NULL UNIQUE REFERENCES notes (id) ON DELETE CASCADE,
    follow_up_id INTEGER NOT NULL REFERENCES follow_ups (id) ON DELETE RESTRICT,
    created_at   TEXT NOT NULL
) STRICT;
CREATE INDEX note_flags_by_follow_up ON note_flags (follow_up_id);
```

- `message_flags` and `checkpoint_flags` are rebuilt with `follow_up_id INTEGER NOT NULL REFERENCES follow_ups (id) ON DELETE RESTRICT` in place of `issue_id`, and one `note` in place of `note` and `evidence_note`. That `note` is filled only on flags of an older issue with several flags. Every other note lives on the follow-up.
- `handovers.follow_up_id` stays nullable: null means its follow-up could not be made.
- `notes.follow_up_id` stays nullable: a note tagged to an issue before the upgrade. `notes.kind` allows `log` and `thought`.
- `flagged_issues`, `issue_events` and `issue_sessions` are dropped. Where something was flagged is now a `flagged` event.

`dismissed` is not used until `follow-ups-link-and-suggest`. It is in the CHECK now, because SQLite cannot change a CHECK without another rebuild of the table.

Alternative: keep the old tables and map names in code. Rejected, because three places would keep two vocabularies and the CHECK could not refuse the old statuses.

### D2. Rules of the data-model skill that are set aside

`status` is derived from the events but stored, because the list, the counts and every session status query read it. Each event write stores the replayed status in the same transaction, as today. `session_title`, `project`, `pointer` and the flags' excerpts are point-in-time facts. `session_id` has no foreign key, because sessions live in the rebuilt snapshot and are deleted.

### D3. Status is a replay

`domain/follow_up_trace.py` (from `issue_trace.py`) goes over the events that are not undone, oldest first: `handover_written` and `reopened` give Waiting; `picked_up` and `linked` give Done for a handover, Picked up for a Fix later and no change for a bookmark; `done` gives Done; `flagged` and `dismissed` change nothing. The continuing session is the last pickup or link after the last `handover_written` or `reopened`.

### D4. Undo marks, it does not delete

Undo takes an `action_id`, sets `undone_at` on that action's events and stores the replayed status. Undoing a link also marks a later `done`. The row that stays is what stops the same pickup from being found again. Mark done that also links, and later the checklist, write several events with one `action_id`, so one Undo takes back exactly those.

Alternative: delete the event, as Remove link does today. Rejected, because the Ledger would forget the user's answer.

### D5. What counts as a pickup

`reconcile` looks at Waiting follow-ups only.

1. **Prompt, every kind:** the first prompt holds `Ledger follow-up FU-<n>`, `Ledger issue #<n>` or the handover's file name; the session started after the last `handover_written` or `flagged` event; it is not a headless run; and no undone or earlier event of this follow-up already names it as found by prompt.
2. **Same session, handovers only:** the session's message count is above the baseline. The baseline is the newest of the handover's stored `message_count`, the count on the last `reopened` event, and the count stored by an undo. When it is unknown, today's time rule applies (updated more than 60 seconds after that event).

`reconcile` runs in a background loop of the backend, started and stopped with the app, every few seconds and only while something is Waiting. It is not a listener of the live snapshot: that snapshot is refreshed by reads, also by reads from another device, so a listener lets a read record a pickup. The walkthrough of task 5.2 found this. The loop also finds a pickup when no page is open. It never starts a Claude run.

Every saved handover stores the message count of its session, whichever route saved it, so the time rule is only for older rows and unreadable transcripts.

"Runs a turn now" no longer counts by itself, because a turn that is ending would close its own handover. A new prompt raises the message count within one refresh, so nothing is lost.

### D6. The upgrade

A new module `api/app/repositories/db/follow_up_upgrade.py` holds the older table shapes and the upgrade. `ensure_log_schema` calls it only when `flagged_issues` exists, after the older catch-up steps, then creates any missing new table.

1. Copy the store to `history.db.before-follow-ups` with SQLite's backup call. An existing copy is kept, not overwritten. When the copy fails, the upgrade stops and the app reports it.
2. Foreign keys off, `BEGIN IMMEDIATE`, check again that `flagged_issues` exists.
3. Make one follow-up per issue with the same id. Kind: handover when it has a `handover_written` event, bookmark for kind `bookmark`, else fix-later.
4. Turn `issue_sessions` role `found` into a `flagged` event and any other role into a `linked` event. Copy `issue_events` with their new names. An issue with no session gets a `flagged` event without one.
5. Where the replay does not give the mapped status, add the step that does (`done` or `reopened`, how `ledger`), dated at the issue's last change.
6. Make a bookmark for each flag with no issue. Its title is the first line of its note, or of its excerpt.
7. Make a handover follow-up for the latest handover of each session that has none.
8. Turn an Issue note into a Thought with a `note_flags` row.
9. Rebuild the child tables, drop the old ones, carry over the highest number, run `foreign_key_check`, commit.

A store with no `flagged_issues` table is new or already upgraded, so a second start does nothing.

Settled while building, after the data-model review:

- The copy is saved while the upgrade holds the write lock, so two starts at once cannot both save one. It is never overwritten: a later upgrade of a restored store saves its copy under the next free name (`-2`, `-3`). A copy that is identical to the newest one is discarded, because an upgrade that keeps failing would otherwise fill the disk.
- The highest number is carried over right after step 3, because the follow-ups of steps 6 and 7 would otherwise take the number of a deleted issue.
- The upgrade has its own small replay, because repositories may not import the domain layer. A test checks that it agrees with `follow_up_trace.py`.
- It runs only when there is no `follow_ups` table, so an older app version that made empty issue tables beside the new ones does not start it again. A store with older `handovers` and no `flagged_issues` is not handled, because the git history shows that both tables shipped in the same commit.
- An issue's only flag gives its note to the follow-up. Several flags keep their own notes.
- Links and events of an issue that no longer exists are dropped, counted in the log and kept in the copy.
- An older handover that a later one replaced keeps a null `follow_up_id`. Only a session's latest handover offers the retry, so null is never read as a failure there.
- The "Resume: " in front of a handover issue's title is removed, because the kind says it.

### D7. Routes

| Route | Does |
|---|---|
| `GET /api/follow-ups?status=&kind=&session_id=` | the list, with steps and flags |
| `GET /api/follow-ups/{id}` | one follow-up |
| `GET /api/follow-ups/{id}/trace` | the text for tools |
| `POST /api/follow-ups` | flag a session: `{session_id, kind, note, title}` |
| `POST /api/follow-ups/{id}/link` | `{session_id}` |
| `POST /api/follow-ups/{id}/done`, `/reopen` | answers carry the `action_id` |
| `POST /api/follow-ups/{id}/undo` | `{action_id}` |
| `POST /api/follow-ups/{id}/github-issue` | today's `/write` |
| `POST /api/sessions/{id}/handover/follow-up` | retry |

`POST /api/sessions/{id}/handover`, which saves a given handover text, makes the follow-up too and answers `{handover, follow_up}`, because every handover makes one.

The flag routes for messages and checkpoints take a `kind`. A message flag also takes an optional `github_issue: {target_id, title, body}`, for a Fix later only. The tag, untag, raise-issue and remove-flag routes go. The page and the API change together, so no old route is kept.

### D8. The page in this change

`web/src/api/types.ts` and `queries.ts` take the new shapes. `IssuesView` keeps its layout with the new words. `IssuePicker`, its tests and `RaiseCheckpointIssueDialog` go. This is throwaway work kept small on purpose: change 2 replaces the view.

## Risks / Trade-offs

- [The upgrade meets data nobody expected] → one transaction, a foreign key check, a copy of the store, and tests that build an older store with every kind of row.
- [Rolling back to an older app version] → the older version would create empty issue tables beside the new ones. The wiki says to restore the copy first.
- [A backup task copies the store during the upgrade] → the write lock and SQLite's backup call both handle it; the busy timeout applies.
- [A Resumed handover that was not finished becomes Done] → this is the agreed rule. The user can reopen it.

## Migration Plan

The upgrade runs at the first start. To go back: stop the Ledger, put `history.db.before-follow-ups` in place of `history.db`, start the older version. Follow-ups made after the upgrade are lost then.
