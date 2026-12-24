# Design

## Context

See proposal.md for why. `scanner.py` reads each main transcript in full on every refresh (`_scan_transcript_file`) and each subagent transcript through a cache keyed on size and time. Neither keeps tool inputs. `ledger.db` is rebuilt from the transcripts; `history.py` copies its rows to `history.db`, where they outlive the files. `parse_placement` knows which folder is a worktree and which repo it came from. `follow_up_events` already has the kind `dismissed` and an undo per action.

Design files: `SessionsIssues.dc.html` and `HandoverIssue.dc.html` (the suggestion lines) and `followups-picker-default-desktop.dc.html`.

## Goals / Non-Goals

**Goals:** a cheap, explainable match.

**Non-Goals:** reading shell commands or git to find edits, scoring by text, suggestions for a Fix later or a Bookmark.

## Decisions

### D1. Storage

```sql
CREATE TABLE IF NOT EXISTS session_edited_files (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id     TEXT NOT NULL,      -- no foreign key: transcripts rows are replaced on each refresh
    path           TEXT NOT NULL,      -- inside the repo, with "/"
    last_edited_at TEXT,               -- null when the transcript line has no time
    UNIQUE (session_id, path)
) STRICT;
CREATE INDEX IF NOT EXISTS session_edited_files_by_path ON session_edited_files (path);
```

It lives in `history.db`. It is a read model of the transcripts while they exist, and the only record once they are pruned, like the `transcripts` and `subagents` rows there. A comment names the source. The scanner hands the files over with the session's row, and the history step writes them: rows are added or updated and never removed while the session exists. Deleting a session deletes them.

Alternative: a JSON list on `transcripts`. Rejected, because the match looks up by path.

### D2. What counts as an edit
Tool calls named `Edit` and `Write` (field `file_path`) and `NotebookEdit` (field `notebook_path`), whose result is not an error. `MultiEdit` is read too: it is no longer in the docs' tool list, but older transcripts can hold it. The result comes in a later line, so the scanner keeps the open calls by id until it sees it. A call with no result yet does not count. The names are one constant, checked against the Claude Code docs while building.

### D3. The path inside the repo
The scanner works out the root from the session's placement: the worktree folder for a worktree, otherwise the project's folder. The path is made relative to it, with `/`, and compared without letter case on Windows. A path outside the root is tried against the repo's other known worktree folders, then dropped.

### D4. The match
`domain/continuation.py` is pure: given a handover (session, time, files) and candidate sessions (project, start, files), it returns the best one and the shared files. The service finds candidates with one query by path, and leaves out headless runs, child sessions, dismissed sessions and sessions whose link was undone by the user after the Ledger found it. The design shows the suggestion again after a hand-linked suggestion is undone, so that case is not left out.

Suggestions are worked out when the list is read and are not stored, so reading still records nothing.

### D5. Answers name the session
`POST /api/follow-ups/{id}/dismiss` takes the `session_id`. `/done` takes an optional `link_session_id`, which the page sends only when it shows a suggestion. The server checks that it is still the suggestion and refuses it with 409 when not. Both are one action for Undo.

### D6. The picker
It searches the existing transcripts route, which already filters by text and pages, and sorts the same project first. It does not load every session.

## Risks / Trade-offs

- [A file that many sessions edit, such as a changelog, gives a wrong suggestion] → it is only a question, it names the file, and a no is remembered.
- [More work on each refresh] → one check per tool line in a loop that already parses each line. A task measures the refresh before and after on a mock folder of transcripts.
- [Old handovers whose transcripts are gone get no suggestion] → stated in the user guide.
