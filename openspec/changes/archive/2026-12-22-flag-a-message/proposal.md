## Why

Issue #165 (section 3) lets the user mark the exact message where a problem happened, which the Timeline checkpoints cannot do. The boards for this work also draw checkpoint flags, issue evidence and manual notes, which were designed in #148 but never built (no `evidence` exists anywhere in the code on main). The user decided to build those here too, so a flagged message, a flagged checkpoint and a note all hang off one evidence model instead of three separate ones.

This change applies after change 1 (terminal removal) is applied and committed. It is written against that state: no terminal start-session hooks in the Flag an issue dialog, and the repo picker reads `/api/repo-targets` from `repo_target_service`.

## What Changes

- **Messages in the session card.** The session detail card gets a Messages section (new read route over the existing transcript reader). Each message has one flag, shown on hover or focus (always on touch). A filled flag shows an Issue chip when an issue exists.
- **Flag a message.** The flag opens the Flag an issue dialog with the message as evidence. It ends three ways: Write an issue, Copy a prompt, or Just bookmark; "Tag to an existing issue instead" is a fourth. Copy a prompt and Just bookmark keep only a filled flag. A message can be evidence for one issue at a time; Remove flag takes the message out of the issue and never deletes the issue.
- **Failure saves nothing.** For a message, Write an issue calls `gh` first and saves the issue and the flag only on success (board: "The message is not flagged and nothing was saved").
- **Survives deletion.** Message flags keep their own text copy and are not purged with their session. A flagged message of a deleted session stays as issue evidence marked "session deleted", with Open message disabled.
- **Timeline count.** The card tag reads "N flagged" (flagged checkpoints plus flagged messages plus card-level open issues). "Flagged only" keeps those sessions, on the Timeline, the All sessions list and the progress report.
- **Checkpoint flags.** Every checkpoint row (and the Started row and session notes) gets a flag with an optional note of up to 140 characters, Flagged only inside the history, unflag with Undo (and a danger confirm when the checkpoint is evidence), Tag to an issue, Raise a new issue, Change issue and Remove from issue.
- **Evidence on the issue.** The Issues view lists evidence (checkpoint and message items with Open checkpoint or Open message), the evidence count on each issue, and Resolved issues can still receive evidence.
- **Add note.** Notes of type Log, Issue or Thought with an optional session, issue tag, next action and remind-me date: a quick note field and a full form on the Timeline and on a session, "Note by you" cards, a Due today card, an Issue-type note that becomes an Open issue added by you, and notes inside an issue's trace.
- **Reminders outside the page.** The desktop widget shows one line for a due reminder and raises a Windows notification, each with Done and Snooze.
- **Data.** New tables `message_flags`, `checkpoint_flags` and `notes` in `history.db`, and `PRAGMA foreign_keys = ON` on every connection.
- **Deviations from the issue text, following the boards.** A bookmark makes no issue (messages and checkpoints). A card flag ended with Just bookmark or Copy a prompt also makes no issue: only a flag is kept (FlagIssue states 2 and 4).
- **BREAKING:** none for users. Reading a session's messages over the API is new; remote reads follow the existing rules.

## Capabilities

### New Capabilities
- `session-flags`: flags on a single message or checkpoint, their endings (issue, prompt, bookmark, tag to an issue), removal, and the evidence an issue lists.
- `session-notes`: manual notes (Log, Issue, Thought), their session and issue tags, next actions and reminders.

### Modified Capabilities
- `session-log`: the Timeline card's flag count includes message and checkpoint flags; flags and notes are stored durably and survive a session's deletion.
- `transcript-history`: `history.db` also holds the flag and note tables; `flagged_only` follows the new count.
- `web-dashboard`: the Messages section and its flag, the dialog's message and checkpoint modes, the checkpoint history flags, the evidence list, notes and Due today in the Timeline and Issues views.
- `desktop-widget`: a line and a notification for a due reminder.

## Impact

- API: `repositories/db/connection.py` (pragma, three tables), `repositories/session_log_store.py`, new `session_flag_store`/`note_store` modules, `services/session_log_service.py`, new flag and note services, `services/message_service.py` (reused), `services/issue_service.py` (gh first for messages), `routers/session_log.py`, new routers for messages, flags and notes, `schemas/`, `domain/issue_draft.py`, `domain/timeline.py`.
- Web: `SessionDialog`, new Messages components, `FlagIssueDialog`, `TimelineCard`, `TimelineView`, `IssuesView`, an issue picker, note form components, `api/queries.ts`, `api/types.ts`, `styles/sessions.css`.
- Widget: renderer line, main-process notification, backend poll.
- Dependencies: change 1 applied and committed first. Change 5 (handover issue) adds a Handover evidence item to the same evidence list; this change leaves a place for it.
- Risk: the change is large (about eleven commit-sized groups). Groups 1 to 5 (messages) ship first and stand alone; later groups can be cut without breaking them.

Wiki pages:
- modified `wiki/contributing/backend/History-Store.md`
- modified `wiki/contributing/backend/API-Routes.md`
- modified `wiki/contributing/backend/Security.md`
- modified `wiki/contributing/frontend/Sessions-Page.md`
- modified `wiki/contributing/services/Widget.md`
- modified `wiki/user-guide/navigating-the-ledger/All-Sessions.md`
- modified `wiki/user-guide/additional-services/Widget.md`
