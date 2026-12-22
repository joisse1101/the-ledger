# Tasks

Each numbered group is one commit-sized concern. Test files are written inside the group that owns the code; the commands run once, in the final test task (11.1), as the project's apply rules say. Boards are in `.scratch/terminal-removal-message-flag-design/`. Spec names in brackets are the requirements a task satisfies.

## 1. Message flag storage

- [x] 1.1 Confirm change 1 is committed on this branch: `repo_target_service` and `GET /api/repo-targets` exist and `FlagIssueDialog.tsx` has no terminal hook. Verify with `grep -rn "useTerminalTargets\|terminal_target_service" api/app web/src` returning nothing. If it fails, stop and report.
- [x] 1.2 Add `PRAGMA foreign_keys = ON` to `_connect_to` in `api/app/repositories/db/connection.py` [transcript-history: The history store also holds flags and notes]. Verify with a test that saving a flag with an unknown `issue_id` is refused (written here, run in 11.1).
- [x] 1.3 Add the `message_flags` DDL from design D1 to `ensure_log_schema`. Load the `jois-data-model-principles` skill and its SQLite reference first. Verify the table and its indexes exist after `ensure_log_schema` runs on an empty store and on an older store (test in `api/tests/repositories/`).
- [x] 1.4 Dispatch the `data-model-reviewer` agent in the foreground (`run_in_background: false`) on the `message_flags` DDL, wait for its report, and decide each finding (fix it or record why not in design.md) before going on. Verify the report is in hand and every finding has a recorded decision.
- [x] 1.5 Add a new `api/app/repositories/message_flag_store.py` (plain SQL, dicts out) with create, get by anchor, list by session, delete, set or clear `issue_id`, and one transaction function that inserts an issue, its `found` link and a flag together. Verify with store tests (create, duplicate refused, unique anchor, one transaction rolls back as a whole).
- [x] 1.6 Extend `open_flag_counts` in `session_log_store.py` to count message flags and exclude open issues created from a flag (design D4) [session-log: Timeline read API]. Verify with tests for 1 bookmark, 1 flagged message filed as an issue, a resolved issue whose flag stays, and `flagged_only` on the Timeline and `/api/transcripts`.
- [x] 1.7 Leave the three new tables out of `purge_session` and add a test that deleting a session keeps its message flags and their text [session-flags: Flags survive the session]. Verify the test file covers it.

## 2. Message flag API

- [x] 2.1 Add `GET /api/sessions/{id}/messages` over `message_service.read_messages` with tool activity included, returning only text and tool-result messages with `index`, role, kind, time, text and `flag` [session-flags: A session's messages can be read]. Verify with route tests for paging, a gone transcript (404) and a flagged message carrying its flag.
- [x] 2.2 Add the flag service (`api/app/services/message_flag_service.py`): re-read the message by anchor, cap the excerpt, refuse a second flag (409), refuse an unknown message (404) [session-flags: Flag a message]. Verify with service tests including a transcript rewritten so the index points elsewhere (resolves by uuid or says not found).
- [x] 2.3 Add the three endings: `bookmark` and `prompt` save only the flag; `issue` runs `gh issue create` first through the existing issue write path, then saves issue, link and flag in one transaction, and on failure saves nothing [session-flags: Write an issue from a message]. Verify with tests using the stubbed `RepoCli`: success, `gh` failure leaves no rows, bookmark makes no issue.
- [x] 2.4 Add `DELETE /api/message-flags/{id}`, `PUT` and `DELETE /api/message-flags/{id}/issue` (tag, change, untag, with the evidence note, refusing an unknown issue, allowing a Resolved one) [session-flags: Remove a message flag, Tag a flag to an existing issue]. Verify with route tests including 404 for an unknown issue.
- [x] 2.5 Extend `POST /api/issues/draft` with optional `message_index` and `issue_draft.FlagContext` with the message role, time and excerpt, so the prompt and body name the message. Verify with `domain/test_issue_draft` cases for a message and without.
- [x] 2.6 Make every flag write local-only and add route tests that a remote request gets 403 and stores nothing [session-flags: Flag a message, Remote device]. Verify with those tests.
- [x] 2.7 Add `evidence` and `evidence_count` to `GET /api/issues` for message items, with `session_deleted` [session-flags: Issues list their evidence]. Verify with service tests for a live and a deleted session.
- [x] 2.8 Docs task: modify `wiki/contributing/backend/History-Store.md` (the `message_flags` table, the purge exemption, the pragma), `wiki/contributing/backend/API-Routes.md` (the new routes, the delete paragraph, the `flag_count` and `flagged_only` wording) and `wiki/contributing/backend/Security.md` (the messages read and local-only flag writes). Verify with `python scripts/check_docs.py`.

## 3. Messages in the session card

- [x] 3.1 Add types and query hooks in `web/src/api/types.ts` and `queries.ts`: `useSessionMessages` (paged), `useFlagMessage`, `useRemoveMessageFlag`, `useTagFlag`; invalidate the timeline and issues keys on every flag change. Verify with hook tests in `queries.test.tsx`.
- [x] 3.2 Build `MessagesSection` in the session card: role, time, text, tool results, Load more, a "N flagged messages" header tag, and `?message=<index>` loading the right page and scrolling to it [web-dashboard: The session card lists messages with a flag on each]. Verify with component tests for paging and the deep link.
- [x] 3.3 Build the message flag button with the five states of the SessionDetail board, hover and focus-within reveal, touch always visible, a name that says which message, and the pressed panel with Show issue and Remove flag. Verify with component tests for each state and keyboard use, and a CSS check for `@media (hover: none)`.
- [x] 3.4 Docs task: modify `wiki/contributing/frontend/Sessions-Page.md` (the Messages section and the flag states) and `wiki/user-guide/navigating-the-ledger/All-Sessions.md` (flagging a message). Verify with `python scripts/check_docs.py`.

## 4. Flag a message dialog

- [x] 4.1 Add a `message` mode to `FlagIssueDialog`: evidence block (excerpt, role, time, session), the Tag, note and Points to fields, steps Copy a prompt, Write an issue and Just bookmark, the primary button wording, Cancel keeps nothing [web-dashboard: Flag a message dialog]. Verify with dialog tests for each ending and for the disabled button reason.
- [x] 4.2 Implement Copy a prompt (drafted prompt in an editable box, repo picker from `/api/repo-targets`, Copy prompt writes it to the clipboard, saves the flag only) if change 1 did not already. Verify with a test that the clipboard receives the prompt and no issue is created.
- [x] 4.3 Implement the failure state: "Couldn't create the issue. The message is not flagged and nothing was saved. Try again." with the note and title kept [session-flags: Write an issue from a message]. Verify with a test where the create call rejects.
- [x] 4.4 Docs task: modify `wiki/contributing/frontend/Sessions-Page.md` (Flagging and the Issues view: the message mode and endings). Verify with `python scripts/check_docs.py`.

## 5. Timeline count, tag to an issue, evidence on the issue

- [x] 5.1 Show the "N flagged" tag on `TimelineCard` beside the status and drop the "issues flagged" line; show the Issue line only when an issue exists [web-dashboard: The Timeline card shows its flags]. Verify with `TimelineView.test.tsx` cases for 1 bookmark, 2 flags and a flagged-only filter.
- [x] 5.2 Build the shared `IssuePicker` (search, status, repo, evidence count, Resolved included, Add as evidence disabled until chosen with its reason, evidence note starting as the flag note, no-match and no-issues states with Raise a new issue and Clear search) [web-dashboard: Tag to an issue picker]. Verify with component tests for each state.
- [x] 5.3 Wire "Tag to an existing issue instead" in the message dialog and Change issue / Remove from issue on the message flag panel. Verify with a flow test: flag, tag, change, remove.
- [x] 5.4 Add the evidence list and the evidence count to `IssuesView` (message items, "From a message", Open message setting `?session=&message=`, disabled with "Session deleted" when `session_deleted`) [web-dashboard: Evidence in the Issues view]. Verify with `IssuesFlow.test.tsx` cases for live and deleted sessions and an issue with none.
- [x] 5.5 Docs task: modify `wiki/contributing/frontend/Sessions-Page.md` (the "N flagged" tag, the picker, the evidence list) and `wiki/user-guide/navigating-the-ledger/All-Sessions.md` (tag to an issue, evidence). Verify with `python scripts/check_docs.py`.

## 6. Checkpoint flag storage and API

- [x] 6.1 Add the `checkpoint_flags` DDL from design D1 to `ensure_log_schema` with the `jois-data-model-principles` SQLite reference loaded. Verify the table, partial unique indexes and the 140-character CHECK exist, and the Started row accepts one flag per session (test).
- [x] 6.2 Dispatch the `data-model-reviewer` agent in the foreground on the `checkpoint_flags` DDL, wait, and decide each finding before going on. Verify the report is in hand and each finding has a recorded decision.
- [x] 6.3 Add `checkpoint_flag_store.py` and the service: flag a checkpoint, a session note or the Started row with an optional note up to 140 characters; refuse a longer note and a second flag on a row; edit the note; unflag, which also drops its evidence; tag, change and untag an issue; raise a new issue from a flag (Open issue, `found` link, no `gh`) [session-flags: Flag a checkpoint, Unflag a checkpoint, Tag a flag to an existing issue]. Verify with store and service tests, including a flag that survives `purge_session`.
- [x] 6.4 Add the routes from design D5 for checkpoint flags, all writes local-only, and add checkpoint evidence to `evidence` and `evidence_count` of `GET /api/issues`. Extend `open_flag_counts` with checkpoint flags. Verify with route tests (403 remote, 422 long note, 404 unknown issue, count 3 for 1 checkpoint plus 2 messages).
- [x] 6.5 Docs task: modify `wiki/contributing/backend/History-Store.md` (the `checkpoint_flags` table) and `wiki/contributing/backend/API-Routes.md` (the checkpoint flag routes). Verify with `python scripts/check_docs.py`.

## 7. Checkpoint flags in the card

- [x] 7.1 Add a flag button to every `CheckpointHistory` row (44 px, tooltip "Flag this checkpoint") and the note box with the 140-character counter, the over-limit message and the red border [web-dashboard: Checkpoint history flags]. Verify with component tests for empty note, 38 of 140 and 152 of 140.
- [x] 7.2 Show flagged rows (filled flag, "Flagged" with time, note, Tag to an issue, Edit note, Remove flag), the Flagged only toggle with "Showing N of M" and Show all, and the history header "N flagged checkpoints" and the card tag. Verify with tests for flagged-only counts.
- [x] 7.3 Implement unflag with Undo and the red confirmation only when the checkpoint is evidence; the save and tag toasts (five seconds, Show on the checkpoint, Show issue, Undo); the two failure messages with Retry. Verify with tests for each toast and both failures.
- [x] 7.4 Implement tagging from a row with `IssuePicker`, the "Evidence for" row (Change issue, Remove from issue) and Raise a new issue (title required) in the dialog's checkpoint mode, and Open checkpoint in the Issues view evidence (history opens at the row; disabled for a deleted session). Verify with flow tests.
- [x] 7.5 Docs task: modify `wiki/contributing/frontend/Sessions-Page.md` (checkpoint flags, evidence) and `wiki/user-guide/navigating-the-ledger/All-Sessions.md` (flagging a checkpoint). Verify with `python scripts/check_docs.py`.

## 8. Notes storage and API

- [x] 8.1 Add the `notes` DDL from design D1 to `ensure_log_schema` with the SQLite reference loaded. Verify the table, the non-empty text CHECK and the partial reminder index exist (test).
- [x] 8.2 Dispatch the `data-model-reviewer` agent in the foreground on the `notes` DDL, wait, and decide each finding before going on. Verify the report is in hand and each finding has a recorded decision.
- [x] 8.3 Add `note_store.py` and the service: create (empty text and past reminder refused; unknown session or issue 404), an Issue note creating its Open issue with a required repo in one transaction, undo (delete), list by session or issue, due list, Done, Snooze one hour or tomorrow 08:00 local [session-notes: Manual notes, An Issue note is an issue, Reminders]. Verify with store and service tests, including snooze moving `remind_at`.
- [x] 8.4 Add the routes from design D5 for notes, local-only writes, and include notes in an issue's trace data and a session's history data. Verify with route tests (403 remote, due list, issue note needs a repo).
- [x] 8.5 Docs task: modify `wiki/contributing/backend/History-Store.md` (the `notes` table) and `wiki/contributing/backend/API-Routes.md` (the notes routes). Verify with `python scripts/check_docs.py`.

## 9. Notes in the dashboard

- [x] 9.1 Build the quick note field (Enter saves a Thought or the chosen type, Saved line with Add details and Undo, empty Enter message) and the Add note buttons on the Timeline, each card and the session card [web-dashboard: Add a note]. Verify with component tests for typing, Enter, empty Enter and Undo.
- [x] 9.2 Build `NoteForm` (type with its hint, text, session, issue tag, next action, Remind me chips and date, error messages under the fields, the Issue repo field) and the saved and failed toasts. Verify with tests for empty text, past date and Issue with no repo.
- [x] 9.3 Show `NoteCard` ("Note by you", dashed border, the text first and the next action on a tinted bar under it) in the Timeline, in a session's checkpoint history and in an issue's trace; add `DueToday` with Done, Snooze 1 hour and Snooze to tomorrow; add the empty "No notes yet" state; show an Issue note under Issues as Open with "Added by you" [session-notes: Notes in the Timeline and in an issue's trace]. Verify with tests for each place and for Due today.
- [x] 9.4 Docs task: modify `wiki/contributing/frontend/Sessions-Page.md` (notes, Due today) and `wiki/user-guide/navigating-the-ledger/All-Sessions.md` (adding a note). Verify with `python scripts/check_docs.py`.

## 10. Reminders on the widget

- [x] 10.1 Spike: in the installed Electron, raise a Windows notification with Done and Snooze buttons (`toastXml`) from the widget's main process with a stub due note, and record the result in design.md Open Questions. Verify the result is written down; if buttons do not work, the fallback (the notification opens the widget line) is the plan.
- [x] 10.2 Add the widget's poll of `GET /api/notes/due`, one line with the note text, Done and Snooze, and one notification per due note (ids remembered in memory) [desktop-widget: Widget shows a due reminder]. Verify with widget tests (`cd widget; npm test`) for the line, once-only notification, Done and Snooze calls; the loopback-only backend rule is asserted.
- [x] 10.3 Docs task: modify `wiki/contributing/services/Widget.md` and `wiki/user-guide/additional-services/Widget.md` (the due reminder line and notification). Verify with `python scripts/check_docs.py`.

## 11. Integration checks

- [x] 11.1 Hand the test task to the `test-runner` agent with the files this change touched: `cd api; pytest`, `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`, `cd widget; npm test; npm run build`. Verify that every command it reports has exit code 0 (the API suite runs on the default temp folder).
- [x] 11.2 Run `python scripts/check_docs.py` from the repo root and confirm every page in the proposal's Wiki pages list changed. Verify exit code 0.
- [x] 11.3 Dispatch the `ui-reviewer` agent against the running page and the boards `FlagIssue.dc.html`, `FlowMessageFlag.dc.html`, `CheckpointFlag.dc.html`, `AddNote.dc.html`, `FlowTimeline.dc.html` and `SessionDetail.dc.html` (the flag on each message) in `.scratch/terminal-removal-message-flag-design/`, at 1440 px. Verify each artboard and state has a verdict; fix every deviation or record it as a deviation.
- [x] 11.4 Run the walkthrough on mock data under `.scratch/`: flag a message with each ending, tag it, delete its session and see "session deleted", flag and unflag a checkpoint, add a quick note and snooze a reminder. Verify each result against the boards and report the differences between the boards and the issue text (bookmark makes no issue, failed create saves nothing, Tag to an existing issue, card-level flags unchanged).

## Workflow follow-up

- Archive the change after review. Delete `.scratch/terminal-removal-message-flag-design/` only once the whole issue #165 is merged, as the issue says.
- Change 5 (handover issue) adds a Handover item to the evidence list after this change.
