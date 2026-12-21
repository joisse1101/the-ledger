## Why

A session that edits files today shows those edits only as collapsed tool cards in the conversation, so
the user cannot review what Claude changed without reading the whole chat or opening an editor. The
redesign adds a second view of the same session, a Changes tab, that lists every changed file as a
diff, and this change builds its screens on the data route that `terminal-changes-api` provides.
It covers the Changes tab part of issue 144, slice 9 (the page shell), and the design's Chat/Changes tabs and Split view.

## What changes

- Add Chat and Changes tabs to the open session on every width, with a badge on Changes that counts the changed files.
- Show each changed file as a diff with line numbers and a label saying whether it is committed.
- Show "No changes yet" with "Files Claude edits will show up here as a diff." when nothing changed.
- Add an "Ask Claude" button on each file that jumps to Chat and puts the file's name in the message box.
- Show an edit tool card in Chat as a diff with + and - marks, with a "Review in Changes" button.
- Add a Split view, on the desktop width only, that shows Chat and Changes side by side.
- Keep the Changes list current while the session runs, and show the "Files unavailable" and large-file results that the data route can return.
- No backend change. No new route.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-terminal`: ADDED requirements for the tabs, the file list, the empty state, "Ask Claude", Split and the refresh rule; MODIFIED "Tool cards expand to show their detail" for the edit diff and "Review in Changes".

## Impact

- Frontend only: `web/src/pages/TerminalViewPage.tsx`, new components under `web/src/components/terminals/`, `web/src/lib/conversation.ts` (edit diffs), `web/src/components/terminals/ToolCard.tsx`, `MessageBox.tsx` and `SessionDock.tsx` (fill request), `web/src/api/` hook for the changes route.
- Wiki: `wiki/contributing/frontend/Terminals-Page.md`.

Depends on: `terminal-layout-shell` (the desktop and tablet layout this lives in), `terminal-session-header` (the header the tabs sit under), `terminal-session-end-resume` (the Resume bar that replaces the message box), `terminal-tasks-view` (the task view that the tabs must leave), `terminal-changes-api` (the changes and diff route and its types).

Unblocks: `terminal-missing-worktree` (its "Files unavailable" state is shown by the tab built here).
