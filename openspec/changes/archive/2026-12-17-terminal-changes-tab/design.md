## Context

This change builds the Changes side of the session page, using the data route that `terminal-changes-api` adds. Earlier merged changes already provide the desktop two-column shell and the tablet drawer (`terminal-layout-shell`), the new header (`terminal-session-header`), the Resume bar for ended sessions (`terminal-session-end-resume`) and the task view (`terminal-tasks-view`). Today `web/src/pages/TerminalViewPage.tsx` renders one column: header, `ConversationView`, `PromptDock` and `SessionDock` (which holds `MessageBox`). Tool cards are drawn by `ToolCard.tsx` from entries that `web/src/lib/conversation.ts` builds; an edit card currently shows the raw JSON input.

Known: the width classes are narrow (under 640 px), medium and wide (1024 px and up), from `web/src/lib/breakpoints.ts` and `useViewportClass`. Known: the edit tools' input shapes are `Edit` (`file_path`, `old_string`, `new_string`), `MultiEdit` (`file_path`, `edits[]` of the same pair) and `Write` (`file_path`, `content`); the first task of this change checks them against real saved transcripts. Assumed: the route and type names of change 9 (written here as "the changes route" and "the diff route") are read from the merged code, not from this document.

The designs followed are `Terminals.dc.html` (Chat, Split and Changes tabs, the Changes column, the edit card with "Review in Changes"), `SessionTablet.dc.html` and `TerminalPhone.dc.html` (Chat and Changes tabs with a count badge), and the "Code changes" paragraph of `FlowTerminal`.

## Decisions

### The tabs are page state, not routes

The selected view (Chat, Split or Changes) is state in `TerminalViewPage`, held per open session and reset to the default when another session opens. The alternative, a route or query parameter per tab, would make a tab linkable, but nothing in the design links to one and it would add history entries for every tab tap on a phone, where Back leaves the session. The default is Split on the wide class and Chat elsewhere, as the design's `startView` shows. When the window narrows out of the wide class while Split is selected, the page shows Chat (the stored value is not changed, so widening again returns to Split).

### Chat and the Changes column are mounted together in Split only

In Chat and Changes view only one is mounted, which keeps a phone light. In Split both are mounted side by side: the Changes column is a fixed 34 rem wide with a left border, as the design's `.chgcol.split` does, and Chat takes the rest. The message box stays under Chat in every view that shows Chat. In the Changes-only view there is no message box; "Ask Claude" switches to Chat, so the user sees where the text lands.

### Changes data comes from the changes route, refreshed by events

A new query hook in `web/src/api/queries.ts` wraps the changes route and a second wraps the diff route. The list refreshes in three cases: when an edit tool call returns its result (the page watches the timeline for a finished Edit, MultiEdit or Write card), when the session state goes from Working to Idle, and every 10 seconds (`CHANGES_POLL_MS`) while the Changes tab or Split is showing and the session is not ended. The poll covers edits made outside Claude, for example by a background task or a command. The alternative of pushing a "changed" frame over the socket was rejected because change 9 is a plain request route and a frame would need a host file watcher for no more than a few seconds of lag. Each refresh keeps the open/closed state of entries, because that state lives in the component keyed by path, not in the query data.

Whether the diff for each file comes in the list response or from the diff route is settled by change 9. This change loads a file's diff when its entry is open and caches it by path and by the list's version, so a refresh that changes a file's counts reloads only that file.

### "Committed" is shown per file

Change 9 defines a file as committed when it differs between the HEAD recorded at session start and the current HEAD. The design's summary line instead says "Committed as 4f2a9c1 on <branch>" for the whole session. This is a departure: the build shows a per-file label, "Committed" or "Not committed", because change 9 gives no single commit hash and a session can commit some files and keep editing others. The summary line is "N files changed, +A -D", as the design's title does.

### The edit diff in Chat is built from the tool's input

An edit card needs no server call: `conversation.ts` builds the diff lines from the call's own input. `Edit` gives old lines marked "-" then new lines marked "+"; `MultiEdit` gives one such block per edit; `Write` gives all lines marked "+". The card shows no line numbers, which is a departure from the design's Chat card (it shows numbers): the input does not say where in the file the text sits, and inventing numbers would be wrong. The Changes tab has the real numbers. An input of an unfamiliar shape falls back to the raw input that the card shows today. The input is capped at the lines the card already shows; a very long edit uses the card's existing truncation.

"Review in Changes" switches the view to Changes (or Split on the wide class), opens that file's entry and scrolls it into view. If the file is not in the list yet (the refresh has not run), the page refreshes the list first, then scrolls once it appears.

### "Ask Claude" fills the message box through a fill request

The box's draft lives inside `MessageBox`. Lifting it to the page would conflict with `terminal-message-delivery`, which keeps the draft safe across a dropped connection. So `SessionDock` and `MessageBox` take one optional prop, a fill request `{ id, text }`. When `id` changes, the box adds the text: if the draft is empty the text replaces it; otherwise it goes on a new line after the draft. The design replaces the draft; this build keeps it, because losing typed text is worse than a second line. The box is focused with the cursor at the end. The button is hidden when there is no message box (session ended, Resume bar showing).

### Files unavailable is shown here, decided by change 9 and 11

The tab shows "Files unavailable" whenever the changes route says the folder is gone. This change owns that rendering; `terminal-missing-worktree` only has to make the session read-only and supply the explanation elsewhere on the page. A paired device and the PC use the same route and proof checks as the other terminal routes, so there is no device-specific code.

## Risks and open questions

- If change 9 returns diffs inside the list instead of through a diff route, the lazy per-file load is dropped and entries render from the list; the components stay the same.
- A very large list (hundreds of files) makes the column long. Entries are open when first shown, but a file's diff is requested only when its entry is open and visible, so a long list does not fetch every diff at once.
- The 10 second poll adds a request per open session while the Changes view shows. It stops when the tab is hidden or the session ended.
- Two-column Split below about 1100 px leaves Chat narrow. Split is limited to the wide class (1024 px and up) as the issue says; the ui-reviewer run in the last group checks 1024 px.

- The edit tools' input field names (`file_path`, `old_string`, `new_string`, `edits`, `content`) are unconfirmed from SDK source / fixtures: the repo fixtures only show `file_path` (and `new_string` in a pending-prompt test), and the SDK package in the venv does not hold the tool schemas. The card therefore reads each field defensively and falls back to the raw input for any other shape.

There are no open questions for the user.

## Decisions from the check

- Routes (merged): `GET /api/terminals/{id}/changes` and `GET /api/terminals/{id}/changes/diff?path=`. Hooks in `web/src/api/queries.ts`: `useTerminalChanges(portalId, enabled)` and `useTerminalFileDiff(portalId, path, enabled)`; neither polls, so the page refetches (query keys `terminalChanges`, `terminalFileDiff`).
- Types in `web/src/api/types.ts`: `TerminalChangesResponse` (`available`, `reason`, `base_commit_short`, `files`, `truncated`), `TerminalChangesFile` (`path`, `added`, `deleted` null when binary, `binary`, `committed`), `TerminalFileDiff` (`available`, `reason`, `path`, `binary`, `hunks`, `truncated`), `TerminalDiffLine` (`kind` context/added/removed, `old_no`, `new_no`, `text`). `reason` is `folder_missing`, `not_a_repository`, `no_baseline` or `git_failed`; "Files unavailable" is `available: false` (200). Diffs come from the diff route, not the list, so the lazy per-file load stands. Binary is a flag on both; too-large is `truncated` (the list's `truncated` means the file list was cut).
- The tab bar sits under the header block (auto-approve row, session strip, connection bar and notices) and above `TaskBar`; the tab views replace the `.main` conversation block. An open task view (`openTaskId`) takes the page, so choosing a tab closes the open task.
