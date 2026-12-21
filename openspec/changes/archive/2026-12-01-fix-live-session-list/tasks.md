# Tasks

## 1. Backend: which registry files count as live

- [x] 1.1 Add a `spare` boolean (default false) to the parsed registry record in `api/app/repositories/claude_sessions.py`, and verify a repository test parses a file with `"spare": true` and one without the field.
- [x] 1.2 Give `load_sessions` an optional `is_running` predicate, applied after the mtime cache on every call. Then drop spare workers and merge records that share a `sessionId`, keeping the greatest `updatedAt` (fall back to `startedAt`, then the higher pid). Verify with repository tests: a dead pid is dropped, a cached file is re-checked on the next call, two files with one id give one row from the newer process, a spare is dropped, and a dead process never wins a merge.
- [x] 1.3 Pass `pid_is_alive` from `api/app/deps.py` into `LiveSnapshot`, which hands it to `load_sessions` for both the list and `is_live_now`. Verify in `api/tests/domain/test_live_snapshot.py` that a dead-pid session is absent from `get()` and from `is_live_now`, using a fake predicate.
- [x] 1.4 Update `wiki/contributing/backend/Live-Sessions-And-Prompts.md` with the rules (running only, one row per session ID, no spares) and run `python scripts/check_docs.py`; verify it passes. Run `cd api; pytest` and `api/tests/test_layers.py` and verify both pass.

## 2. Widget: the "bg" pill

- [x] 2.1 Add `kind: string` to `LiveSession` in `widget/src/shared/types.ts` and render `<span class="kind-pill" title="Background session, no window">bg</span>` after the branch in `renderRow` (`widget/src/renderer/view.ts`) only when `kind === "bg"`. Verify with Vitest cases for a `bg` row, an `interactive` row and an unknown kind (only the first shows a pill).
- [x] 2.2 Style `.kind-pill` in `widget/src/renderer/style.css` from the existing tokens, with `color: inherit` and reduced opacity inside `.row.pending`, `.row.done` and `.row.error`, as `.branch` does. Verify by loading the widget against a mock backend (under `.scratch/`) with `bg` rows in plain, pending, idle and error states, at light and dark themes and low transparency, and confirming the pill is readable in each.
- [x] 2.3 Update `wiki/contributing/services/Widget.md` for the pill and the shared list rules, and run `python scripts/check_docs.py`. Run `cd widget; npm test; npm run build` and verify both pass.

## 3. Web: the "bg" pill in the Live list

- [x] 3.1 Render the same "bg" pill beside the project name in `web/src/components/sessions/LiveList.tsx` for `kind === "bg"`, using the existing badge styling and the same hover title, so it shows on table rows and on cards. Verify in `LiveList.test.tsx` with cases for a `bg` session, an `interactive` session, and a card layout.
- [x] 3.2 Update `wiki/contributing/frontend/Sessions-Page.md` for the pill, and run `python scripts/check_docs.py`. Run `cd web; npm test; npm run build` and verify both pass.

## 4. Integration check

- [x] 4.1 Against a mock registry folder under `.scratch/` (never the real `~/.claude/sessions/`), start the backend with a fake liveness predicate or a throwaway process and verify the Live API returns: a dead file absent, two files with one id as one row, a spare absent, and a `bg` session present with `kind: "bg"`. Remove the scratch files afterwards.

## Workflow follow-up

- Archive the change after review; the archive guidance requires the wiki pages above to be up to date first.
