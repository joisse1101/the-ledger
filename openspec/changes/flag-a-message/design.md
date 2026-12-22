# Design

## Context

See proposal.md for why. State this design assumes: change 1 (terminal removal) is applied and committed, so `FlagIssueDialog` has no terminal hooks and the repo picker uses `/api/repo-targets` from `repo_target_service`. Change 1 also drops "Start a session" and "Resume from handover", so the dialog's second step is Copy a prompt, and this change implements that step if change 1 left it out.

What exists on main (read from the code):
- `flagged_issues` and `issue_sessions` store whole-session flags. `history.db` holds the log tables, created by `ensure_log_schema` in `api/app/repositories/db/connection.py`. Rows use `INTEGER PRIMARY KEY AUTOINCREMENT`, text timestamps from `datetime.isoformat()` in UTC, no CHECK, no foreign key, no `STRICT`.
- `_connect_to` never runs `PRAGMA foreign_keys = ON`, so a declared foreign key is decoration today.
- `session_service.delete_session` calls `session_log_store.purge_session`, which deletes checkpoints, handovers and issue links of the session.
- `open_flag_counts` in `session_log_store` is the single source of `flag_count` for the Timeline, the All sessions list and the progress report.
- `message_service.read_messages` and `domain/transcript_messages.py` read a transcript into messages and are used by the MCP `read_messages` tool and the checkpoint summariser, so they stay.
- The session card (`SessionDialog.tsx`) has no message list. `TimelineCard.tsx` has a `CheckpointHistory` list whose rows are the Started row plus the checkpoints.
- Nothing named "evidence", "checkpoint flag" or "note by you" exists in the code.

The boards are in `.scratch/terminal-removal-message-flag-design/`: FlagIssue, FlowMessageFlag, CheckpointFlag, AddNote, FlowTimeline, SessionDetail, TimelineCard, HandoverIssue (evidence on a deleted session), SessionsIssues. Where a board and the issue text differ, the board wins and the difference is reported: a bookmark makes no issue; a failed Write an issue saves nothing; Tag to an existing issue is a fourth ending.

## Goals / Non-Goals

**Goals:**
- One evidence model for messages and checkpoints, so an issue lists both the same way.
- Flags that outlive their session and keep their own text.
- Message flags land first and stand alone; checkpoint flags, notes and reminders follow in later commit-sized groups.

**Non-Goals:**
- Handover evidence and `get_issue_trace` (change 5). The evidence list is built so a third source can join.
- Reworking the card-level dialog beyond its endings: Write an issue from a card still saves the flag first and then writes the issue (a failed write keeps the flag). Just bookmark and Copy a prompt from a card now keep only a flag (see D-card below).
- Issue status names (the statuses change owns them) and the Claude-on-request actions.
- Flagging a note by the user, or a tool call on its own.

## Decisions

### D1. Three new tables, each with a nullable `issue_id`

A flag is evidence for at most one issue (FlowMessageFlag: "One message can carry one flag. A message can only be evidence for one issue at a time"; CheckpointFlag: "A checkpoint belongs to one issue at a time"). So the link is a nullable foreign key on the flag row. An issue's evidence is the union of `message_flags` and `checkpoint_flags` where `issue_id` is its id. No join table and no polymorphic `(kind, id)` column, so every link has a real foreign key.

Alternative considered: one `issue_evidence` table pointing at either source. Rejected: it needs a nullable pair of keys or an untyped id, and it adds a table for a one-to-many link.

Store kind: system of record for all three (the user's marks cannot be rebuilt). SQLite dialect: `STRICT`, explicit `ON DELETE`, each foreign key column indexed by hand.

```sql
CREATE TABLE IF NOT EXISTS message_flags (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id     TEXT    NOT NULL,   -- no foreign key: the flag must outlive its session's rows
    entry_uuid     TEXT,               -- transcript entry uuid, the anchor; null when the entry has none
    block_position INTEGER NOT NULL DEFAULT 0 CHECK (block_position >= 0),  -- which message of that entry
    message_index  INTEGER NOT NULL CHECK (message_index >= 0),  -- a hint: position with tool activity included
    role           TEXT    NOT NULL CHECK (role IN ('user', 'assistant')),
    kind           TEXT    NOT NULL CHECK (kind IN ('text', 'tool_result')),
    message_at     TEXT,               -- the message's own time; null when the entry has none
    excerpt        TEXT    NOT NULL,   -- a point-in-time copy, capped, so evidence reads after deletion
    note           TEXT    NOT NULL DEFAULT '',
    evidence_note  TEXT    NOT NULL DEFAULT '',
    issue_id       INTEGER REFERENCES flagged_issues (id) ON DELETE RESTRICT,  -- null: bookmarked only
    created_at     TEXT    NOT NULL,
    updated_at     TEXT    NOT NULL,
    UNIQUE (session_id, message_index)
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS message_flags_by_anchor
    ON message_flags (session_id, entry_uuid, block_position) WHERE entry_uuid IS NOT NULL;
CREATE INDEX IF NOT EXISTS message_flags_by_issue ON message_flags (issue_id);

CREATE TABLE IF NOT EXISTS checkpoint_flags (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id    TEXT    NOT NULL,    -- no foreign key, as above
    checkpoint_id INTEGER,             -- null for the Started row; no foreign key: purge_session deletes checkpoints
    row_at        TEXT,                -- the row's time
    excerpt       TEXT    NOT NULL,    -- point-in-time copy of the row text, capped
    note          TEXT    NOT NULL DEFAULT '' CHECK (length(note) <= 140),
    evidence_note TEXT    NOT NULL DEFAULT '',
    issue_id      INTEGER REFERENCES flagged_issues (id) ON DELETE RESTRICT,
    created_at    TEXT    NOT NULL,
    updated_at    TEXT    NOT NULL
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS checkpoint_flags_by_checkpoint
    ON checkpoint_flags (session_id, checkpoint_id) WHERE checkpoint_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS checkpoint_flags_by_start
    ON checkpoint_flags (session_id) WHERE checkpoint_id IS NULL;
CREATE INDEX IF NOT EXISTS checkpoint_flags_by_issue ON checkpoint_flags (issue_id);

CREATE TABLE IF NOT EXISTS notes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    kind        TEXT    NOT NULL CHECK (kind IN ('log', 'issue', 'thought')),
    text        TEXT    NOT NULL CHECK (length(trim(text)) > 0),
    session_id  TEXT,                  -- optional; no foreign key, a note outlives its session
    issue_id    INTEGER REFERENCES flagged_issues (id) ON DELETE RESTRICT,  -- the tagged issue; for kind 'issue', the issue it made
    next_action TEXT    NOT NULL DEFAULT '',
    remind_at   TEXT,                  -- UTC time it becomes due; Snooze moves it; null: no reminder
    done_at     TEXT,                  -- set by Done; null while the reminder is live
    created_at  TEXT    NOT NULL,
    updated_at  TEXT    NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS notes_by_session ON notes (session_id);
CREATE INDEX IF NOT EXISTS notes_by_issue ON notes (issue_id);
CREATE INDEX IF NOT EXISTS notes_by_remind ON notes (remind_at) WHERE done_at IS NULL;
```

Reasoning on the details:
- `excerpt` is a point-in-time fact, not a copied column (data-model principles, Exceptions): it is the text as it was flagged, and it must read after the transcript or checkpoint is deleted. It is capped (about 400 characters for a message, 280 for a checkpoint row), set by the server.
- "Session deleted", the Issue chip, "flagged by" and the evidence count are derived at read time. Whether a prompt was copied or a bookmark was saved is not stored: both are `issue_id IS NULL`.
- `message_index` alone is weak (it changes with the tool-activity flag, shifts if the parser's filters change, and one entry uuid yields several messages). The anchor is `(entry_uuid, block_position)`; `message_index` is a hint, fixed to the tool-activity-included reader, and used when an entry has no uuid. A message that resolves by neither shows "message no longer found".
- Foreign keys: `issue_id` is a real key with `RESTRICT`, because no route deletes an issue and silently unlinking would drop evidence. `session_id` and `checkpoint_id` have none, on purpose, and that is the reason in the DDL comments.
- Timestamps use `isoformat()` UTC (`+00:00`) like `checkpoints` and `handovers`, because `handover_is_current` and the Timeline compare them across tables. This sets aside the principles' `...Z` form so one store keeps one form. `STRICT` and the `CHECK`s are used on the new tables only; the older tables are left alone.
- `entry_uuid` and `message_at` are nullable because a transcript entry can lack either; `remind_at`/`done_at` are nullable because a note may have no reminder.
- `checkpoint_flags` has no `row_kind` column: the reviewer found it redundant, because it always equalled `checkpoint_id IS NULL`, so it was dropped and the Started-row unique index uses `WHERE checkpoint_id IS NULL`. The API still returns `row_kind` (`started` or `checkpoint`; a note written by the session is a checkpoint), computed from `checkpoint_id`.
- The `data-model-reviewer` agent runs in the foreground after each DDL task (groups 1, 6 and 8) and each finding is decided before the group is done.

Review of `message_flags` (data-model-reviewer, group 1): two minor findings, both kept. (1) `created_at`/`updated_at` have no SQL default: the application always writes them and the older log tables do the same, so no default is added. (2) `entry_uuid` and `message_at` are nullable with a stated reason; when `entry_uuid` is null, `UNIQUE (session_id, message_index)` is the only duplicate guard, which is intended.

Review of `checkpoint_flags` (data-model-reviewer, group 6): `row_kind` was redundant with `checkpoint_id IS NULL` and was dropped (the API still reports `row_kind`, computed). The foreign key is named `issue_id` although the table is `flagged_issues`: kept, because `issue_sessions` and `message_flags` already use `issue_id` and renaming one table would split the convention. The 140-character CHECK exists on checkpoint notes only; message flag notes have no length rule in the spec.

Review of `notes` (data-model-reviewer, group 8): no real findings. Two optional cross-column CHECKs were offered (`kind <> 'issue' OR issue_id IS NOT NULL`, `done_at IS NULL OR remind_at IS NOT NULL`) and skipped: an Issue note is saved in the same transaction as its issue but a failed undo path may clear it, and Done on a note with no reminder is allowed on purpose.

### D2. `PRAGMA foreign_keys = ON` in `_connect_to`

Added next to the WAL pragma so every connection to both databases enforces keys. No existing table declares a key, so nothing changes for old rows. A test saves a flag with an unknown `issue_id` and expects a refusal.

### D3. Flags are not purged with the session

`purge_session` keeps its list (`checkpoints`, `handovers`, `handover_failures`, `issue_sessions`, portal starts) and gains a test that the three new tables survive. A flag with no issue (a bookmark) of a deleted session then shows nowhere, since no card exists for it. That is accepted and recorded: the issue text says flagged messages of a deleted session stay, and the only place a deleted session's flag can show is as an issue's evidence.

### D4. Flag count and `flagged_only`

`open_flag_counts` becomes one query returning, per session, `message_flags + checkpoint_flags + open linked issues that no flag created`. An issue counts as created by a flag when a message or checkpoint flag of that session points at it, so one problem is never counted twice. A message or checkpoint flag counts while it exists, whether or not its issue is resolved. Because the Timeline, the All list and the progress report already read this function, none of them changes. Alternative: count in each reader. Rejected for the duplication.

### D5. API shapes

Local-only writes use the existing `_local_only` guard. Reads follow the normal access rules; the messages route exposes transcript text, so it takes the same gate as the other session reads and is covered in `wiki/contributing/backend/Security.md`.
- `GET /api/sessions/{id}/messages?offset&limit`: wraps `message_service.read_messages` with tool activity included, returns only text and tool-result messages, each with `index`, `flag` (id, issue id and title or null). 404 when the transcript is gone.
- `POST /api/sessions/{id}/message-flags` with `{index, ending: bookmark | prompt | issue, tag, note, target_id, title, body}`. The server re-reads the message at that anchor, builds the excerpt, and for `issue` runs `gh issue create` first (the `issue_service.write_issue` call), then writes the issue, the `found` link and the flag in one transaction. 409 when already flagged or `gh` fails. Returns the flag and issue.
- `DELETE /api/message-flags/{id}`; `PUT /api/message-flags/{id}/issue` with `{issue_id, evidence_note}` to tag or change; `DELETE /api/message-flags/{id}/issue` to untag.
- Checkpoint flags: `GET /api/sessions/{id}/checkpoint-flags`, `POST /api/sessions/{id}/checkpoint-flags` `{checkpoint_id | started, note}`, `PATCH /api/checkpoint-flags/{id}` (edit note), `DELETE /api/checkpoint-flags/{id}` (also drops its evidence), `PUT`/`DELETE .../issue` as above, and `POST /api/checkpoint-flags/{id}/raise-issue` `{title}` which creates an Open issue (no `gh`) and tags the flag to it.
- Notes: `POST /api/notes`, `DELETE /api/notes/{id}` (Undo), `GET /api/notes?session_id&issue_id`, `GET /api/notes/due`, `POST /api/notes/{id}/done`, `POST /api/notes/{id}/snooze` `{until: hour | tomorrow}`. An Issue-type note creates its issue in the same transaction.
- `POST /api/issues/draft` gains optional `message_index`, so the drafted prompt and body name the message, its role and time (`issue_draft.FlagContext`).
- `GET /api/issues` adds `evidence` (items from both flag tables with `session_deleted`) and `evidence_count`; `session_deleted` is true when no transcript exists and the session is not live.

### D6. Frontend structure

- A `MessagesSection` in the session card pages 100 at a time (Load more) and, when `?message=<index>` is in the URL, loads the page holding that message and scrolls to it. The Issues view's Open message sets `?session=&message=`. The flag button is a small component with the five states of SessionDetail (empty, hover, filled with chip, pressed panel, filled with no chip); reveal uses `:hover` and `:focus-within`, and `@media (hover: none)` shows it always.
- `FlagIssueDialog` gains a `message` mode and a `checkpoint` mode that show the evidence block and, for a message, the three endings plus a link to the picker. A shared `IssuePicker` is built in the messages group and reused by checkpoint tagging.
- `CheckpointHistory` rows get a flag column, the 140-character note box, Flagged only, toasts with Undo (a small shared toast already used elsewhere is reused if present; otherwise a local one), and the Evidence-for row.
- Notes: a `NoteQuick` field, a `NoteForm`, `NoteCard` ("Note by you"), `DueToday`, and notes inside the issue trace. Issue-type notes show under Issues as Open with "Added by you", the repo and the next action first.

### D7. Reminders outside the page

The widget already talks to the backend on loopback. It polls `GET /api/notes/due`, shows one line, and raises an Electron `Notification` once per due note (it remembers the ids it has notified in memory, so a widget restart can notify again; accepted). Done and Snooze call the local routes. No backend timer is added. Windows notification buttons need Electron's `toastXml`; a spike task checks that the buttons work in the installed Electron, and if not the notification opens the widget line, where Done and Snooze live. The reminder day is stored as 08:00 local of that day, converted to UTC; Snooze to tomorrow is 08:00 local too.

### D8. Order and cutting

Message flags (groups 1 to 5) are independent of checkpoint flags (6 and 7), notes (8 and 9) and widget reminders (10). Each group is one commit. Cutting 6 to 10 later leaves a working feature.

## Review follow-ups and recorded deviations

Closed after the first review of the web UI against the boards:

- **Long history.** `CheckpointHistory` folds a history of more than four entries to its newest four and says "N earlier entries hidden here" (CheckpointFlag frame A) with Show earlier. The board does not say how many rows stay; four is the count drawn.
- **Issue line.** The Timeline card's "Issue: <title>" is a link to the Issues view on that issue.
- **Escape.** Escape on the flag dialog closes only that dialog: it stops the key from reaching the card, and the session card ignores a cancel while a dialog opened from it is open.
- **Done state.** A copied prompt ends with Close only, as FlagIssue state 4 draws it; "Copy again" is gone.
- **Open checkpoint under Group by Project or filters.** Open checkpoint drops `?group=` because that grouping draws the report, which has no cards. If the session is still hidden by filters the Timeline says so and offers Clear filters.

Card flags (second review, FlagIssue states 1 to 4): Just bookmark and Copy a prompt from a Timeline card keep only a flag and make no issue, as the board draws it ("No issue was made: the flag is kept on its own", "it does not appear under Issues"). The earlier build kept a bookmark as an issue row and gave a copied prompt an issue row too, with the reason that the card flow was out of scope; that reason did not hold, because the board draws those frames for the card. Now the card dialog saves a `bookmark` row for both endings. The server leaves an open bookmark row with no issue link out of the issue list (`session_log_store.list_issues`), so it is not under Issues and not in the Issues count, but it is still linked to the session and counts in "N flagged" and Flagged only. Write an issue from a card keeps the chosen tag. Rows saved before this change stay readable: an old open bookmark disappears from the Issues list and stays a flag on its card; an old copied-prompt row stays an issue. The card hints now read as on the board ("Make a prompt for a fresh session and copy it.", "Only the flag is kept. It is not an issue.").

Deviations that stay:

- **Card tag text: "N flagged".** CheckpointFlag frame E draws "2 flagged checkpoints" on the card, while the issue text, FlowMessageFlag and FlowTimeline say "N flagged". The tag counts checkpoints, messages and open card issues, so "checkpoints" would be wrong; the build keeps "N flagged". The history header still says "N flagged checkpoints".
- **Resumes chip wording.** HandoverIssue state 2 draws "Resumes: Resume: <title>", while SessionsTimeline, TimelineCard and FlowClaudeOnRequest draw "Resumes issue: <title>". The page-level boards win: the chip reads "Resumes issue: <title>".

- **See how has no target on the board.** SessionsIssues draws the link without saying where it goes. It opens the Timeline, where a checkpoint or message is flagged and tagged.
- **Quick note confirmation.** AddNote frame A1 draws an inline line with Add details and Undo for the one-line field, and frame C draws the toast for the form. Both are built as drawn, so the quick note is not a toast even though the rest of the project avoids toasts for copy feedback.
- **Tag on a message flag.** FlagIssue state 6 draws a Tag selector (Issue found or Bookmark). It is removed in message mode: the Next step choice (Just bookmark or another ending) carries the same meaning, and the server stores no tag for a message flag (`MessageFlagBody` rejects it). The card flow keeps its Tag selector.
- **Body on a message flag.** State 6 draws a Title only, so the Body field is hidden in message mode. The drafted body is still sent, so the issue stays usable. The card flow (state 3) keeps its Body field.
- **Notes on the Timeline: two boards disagree.** AddNote frame D draws notes inside the bands next to the session cards, while SessionsTimeline draws a separate "Notes by you" list above the bands. The build follows AddNote D (notes interleaved by time, a Due today card on top, no separate list), because it is the board for notes and it matches the issue's trace. From SessionsTimeline it takes the filter rule: notes show only with Status at All and Flagged only off. The boards give no rule for placing a note in a band, so the build uses: a note tied to a session in Now goes in Now, another note newer than the last visit goes in Since you left, and the rest go in their day. Range and Project also narrow the notes (a note outside the range, or with a Project chosen and no session on the page, is left out); no board draws this.
- **Next action under the text.** The AddNote prose says the next action is shown above everything else, but frames D and E2 and SessionsTimeline all draw the text first and the tinted next-action bar under it. The build follows the drawings. The Issues view card (frame E1) keeps its next action first.

## Risks / Trade-offs

- [Large change] → eleven commit-sized groups, messages first, each group's own tests; later groups can be split into their own changes.
- [Overlap with change 1 on `FlagIssueDialog`, `issue_service` and the repo picker] → this change is applied after change 1 is committed and rebased onto it; the first task checks that `/api/repo-targets` and `repo_target_service` exist.
- [Overlap with the statuses change on Timeline filters, `Flag an issue from a Timeline card` and the Issues view] → delta specs here ADD requirements rather than rewrite those; only `Timeline read API` is MODIFIED. Expect a small merge at archive.
- [Change 5 adds Handover evidence to the same list] → the evidence list is a union of sources, so a third source is one more query.
- [Message identity drifts if a transcript is rewritten] → anchor by entry uuid plus block position, verify the excerpt prefix, show "message no longer found".
- [Large transcripts] → pages of 100 and a deep link that loads the right page; the transcript is streamed, not held.
- [Message text may hold secrets] → the excerpt stays on this PC, is capped, and the issue body is shown and editable before Create issue.
- [Windows notification buttons may not work in the installed Electron] → spike first; fallback is the widget line.
- [Foreign keys now enforced] → no existing table declares one; tested.
- [Remote reads of message text] → same gate as other session reads; documented in Security.
- [Boards reviewed from markup only] → the final `ui-reviewer` task renders them.

## Migration Plan

`ensure_log_schema` adds the tables with `CREATE TABLE IF NOT EXISTS`, so an existing `history.db` upgrades in place and keeps every row. No backfill: existing issues have no evidence. Rollback is to leave the tables unused; they hold only new data.

## Open Questions

- Whether the Windows notification buttons work with the Electron version installed. Spike result (group 10, read from the installed Electron 45.7.0 typings in `electron.d.ts`, and a unit harness with a stubbed Notification class; no real notification was shown and Electron was not launched). The typings allow buttons two ways. First, `NotificationConstructorOptions.actions` takes `NotificationAction[]` with `type: 'button' | 'selection'` and a `text` label, and the `Notification` class emits an `'action'` event whose details carry `actionIndex` and `selectionIndex` (win32). Second, `toastXml` (win32 only) replaces the whole toast, which gives full control but needs hand-written XML. Chosen design: use `actions` with two buttons, "Done" (index 0) and "Snooze 1 hour" (index 1), plus the `'click'` event, which brings the widget forward, where the widget line also offers Snooze to tomorrow 08:00. `toastXml` is not used because `actions` is enough for the board's two buttons. The notification is built through an injectable factory (`NotificationFactory` in `widget/src/main/reminders.ts`), so tests stub it. Not confirmed: that Windows actually renders the buttons and delivers `'action'` for an unpackaged dev build, since that needs a real notification, which the spike was told not to show. If a button does not appear, a click still reaches the widget line, so the fallback is already built in.
- Whether Done on a reminder should also stay visible in the Timeline as a past note (current plan: it stays as a note, only the reminder clears).
