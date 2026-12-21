## 1. Check what the change builds on

- [x] 1.1 Read the merged `terminal-changes-api` code (`api/app/schemas/terminals.py`, `api/app/routers/terminals.py`, `web/src/api/types.ts`) and note the route paths, the file entry fields, how a diff is returned and how "Files unavailable", binary and too-large results are reported; fix names in the later tasks to match.
- [x] 1.2 Verify the edit tool inputs: search saved transcripts or the history tests under `api/tests/` for real `Edit`, `MultiEdit` and `Write` tool_use inputs and confirm the field names (`file_path`, `old_string`, `new_string`, `edits`, `content`). If a real shape differs, record it in design.md before coding.
- [x] 1.3 Read the merged `TerminalViewPage.tsx` layout from `terminal-layout-shell`, `terminal-session-header`, `terminal-session-end-resume` and `terminal-tasks-view` and decide where the tab bar sits (under the header, above the task bar).

## 2. Data hooks and diff building

- [x] 2.1 Add the query hooks for the changes route and the diff route in `web/src/api/queries.ts`, with types in `web/src/api/types.ts` if change 9 left any out, going through `deviceAuth.terminalFetch`.
- [x] 2.2 Add `CHANGES_POLL_MS = 10_000` and a hook (`web/src/hooks/useSessionChanges.ts`) that refreshes on an edit result, on Working to Idle, and by poll while the view is shown and the session is not ended.
- [x] 2.3 In `web/src/lib/conversation.ts` add a pure `editDiff(name, inputJson)` that returns "+" and "-" lines for `Edit`, `MultiEdit` and `Write`, or null for any other shape; export the edited file path for the card.
- [x] 2.4 Tests: `conversation.test.ts` for `editDiff` (each tool, a multi-line edit, an unfamiliar input, invalid JSON); a hook test for the three refresh triggers with a mocked fetch.

## 3. Tabs and Split

- [x] 3.1 Build from the design files in `.scratch/terminals-session-design/` (`Terminals.dc.html`, `SessionTablet.dc.html`, `TerminalPhone.dc.html`): add a `ViewTabs` component (Chat, Changes, and Split only on the wide class) with the file-count badge, reusing the design markup where it fits.
- [x] 3.2 In `TerminalViewPage.tsx` hold the selected view per session, default Split on wide and Chat elsewhere, show Chat when Split is selected below the wide class, and leave the task view when Changes is chosen.
- [x] 3.3 Lay out Split as Chat plus a 34 rem Changes column with a left border in `TerminalView.module.css`, and make the Changes-only view fill the width.

## 4. The Changes view

- [x] 4.1 Add `ChangesView` (`web/src/components/terminals/ChangesView.tsx` and CSS): summary line "N files changed, +A -D", one `ChangedFile` entry per file with path, counts, "Committed" or "Not committed", open/close, and a diff with line numbers and +/- marks.
- [x] 4.2 Load a file's diff only while its entry is open; keep open/closed state keyed by path so a refresh does not reset it.
- [x] 4.3 Add the empty state ("No changes yet", "Files Claude edits will show up here as a diff."), the "Files unavailable" state, the one-sentence error with "Try again", and the one-line explanation for binary and too-large files.
- [x] 4.4 Tests: `ChangesView.test.tsx` for the summary, committed labels, closing an entry, refresh keeping state, each empty/error state and the binary file line.

## 5. Chat links

- [x] 5.1 In `ToolCard.tsx` show `editDiff` lines with "+" and "-" marks for edit cards, keep the raw input as the fallback, and add the "Review in Changes" button (shown whether or not the diff built).
- [x] 5.2 Wire "Review in Changes" in the page: switch to Changes (Split on wide), open the file's entry, refresh the list if the file is missing, and scroll it into view.
- [x] 5.3 Add the fill request prop to `SessionDock.tsx` and `MessageBox.tsx` (replace an empty draft, otherwise add on a new line, focus with the cursor at the end) and the "Ask Claude" button on each file, hidden when there is no message box.
- [x] 5.4 Tests: `ToolCard.test.tsx` (diff marks, fallback, button), `MessageBox` fill request (empty, with draft), `TerminalViewPage.test.tsx` for Ask Claude and Review in Changes end to end with mocked sockets and fetch.

## 6. Docs and review

- [x] 6.1 Update `wiki/contributing/frontend/Terminals-Page.md` (the view tabs, Split, the changes hooks, the fill request, the new components in the "Where the code is" list) and add the new hooks to `wiki/contributing/frontend/Api-Layer.md`; run `python scripts/check_docs.py` from the repo root.
- [x] 6.2 Run the `ui-reviewer` agent against the design files in `.scratch/terminals-session-design/` at 390, 768, 1024 and 1280 px, and fix what it finds.

## 7. Tests

- [x] 7.1 Run `cd web; npm test` (full run), then `cd web; npm run build`, one after the other and with no other suite running.
