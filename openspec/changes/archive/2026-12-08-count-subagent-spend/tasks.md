# Tasks

All test data is mock: fixture transcripts, `meta.json` files and links files built under the test's temporary folder in the shapes recorded in design.md (Context). No task reads the real `~/.claude`.

## 1. Read subagents and price them

- [x] 1.1 Add `claude-haiku-5-5` and `claude-fable-5-2` to `_MODEL_PRICING` in `api/app/repositories/db/scanner.py`, with prices taken from the `claude-api` skill's pricing reference. Verify with a scanner test that a turn on each model gets a non-None cost.
  result: `pytest tests/repositories/test_claude_db.py` -> 69 passed; new test prices both models, `unpriced_models` empty
- [x] 1.2 Scan `*/*/subagents/agent-*.jsonl` and each `agent-*.meta.json` beside it into subagent records (agent id, type, description, model, start and end times, message count, estimated cost, unpriced models, depth), memoized per file by `(size, mtime_ns)`. Verify with new tests in `api/tests/repositories/test_claude_db.py`:
  - two subagents under a session;
  - a missing `meta.json`;
  - an unparseable file being skipped;
  - an unchanged file not being re-read.
  result: `pytest tests/repositories/test_claude_db.py` -> 79 passed, including the 5 new subagent-scan tests
- [x] 1.3 Collect `Agent` tool-use ids per transcript and place each subagent under the subagent whose file holds its `toolUseId`, else directly under the session. Verify with a test of a nested subagent, and one whose starting call is not found.
  result: `pytest tests/repositories/test_claude_db.py` -> 79 passed; nested, starting-call-not-found and cycle tests pass
- [x] 1.4 Make an `estimated` session cost add its subagents' estimates and merge their unpriced models, and leave an `exact` cost unchanged. Verify with the spec's "Exact cost is not inflated" ($2.00 stays $2.00) and "Estimate includes subagents" ($1.20 + $0.30 = $1.50) scenarios as tests.
  result: `pytest tests/repositories/test_claude_db.py` -> 79 passed; exact $2.00 stays $2.00, estimate 1.20+0.30 = 1.50; full `pytest` from `api/` -> 1687 passed
- [x] 1.5 Update `wiki/contributing/backend/Data-Layer.md` (subagent scan, nesting rule, cost rule) and replace the September "temp folder" claim. Verify that `python scripts/check_docs.py` passes.
  result: `scripts/check_docs.py` -> docs check passed; the temp-folder claim lives only in the archived 2026-09-29 change, so the wiki's old cost sentence was replaced instead

## 2. Store lineage

- [x] 2.1 Add the `subagents` table and the `transcripts.parent_session_id` column to the snapshot schema and to `_ensure_history_schema()`, as additive changes, and write subagent rows on refresh. Verify with a test that an existing `history.db` without them is upgraded in place and keeps its rows.
  result: pytest test_session_lineage_store.py + test_claude_db.py + test_worktree_schema.py + test_backup_history.py -> 110 passed; legacy history.db upgraded in place keeps its row
- [x] 2.2 Upsert subagent rows and parent ids into `history.db` in `api/app/repositories/db/history.py`, with live scan winning on merge. Verify with a test that a session pruned from disk keeps its parent id and subagents (spec scenario "Pruned session keeps its helpers").
  result: same pytest run -> 110 passed; test_pruned_session_keeps_its_parent_id_and_subagents passed
- [x] 2.3 Read `session-links.jsonl` from `data_dir.history_dir()` on refresh, memoized by size and mtime. The reader skips malformed lines, de-duplicates by `(child, parent)`, keeps the earliest parent per child, drops self links and cycle-closing links, and treats a missing parent as none. Verify with tests for each of those rules.
  result: same pytest run -> 110 passed; links-reader tests for malformed lines, dedupe, earliest parent, self link, cycle, missing parent, memoization passed; test_layers.py -> 2 passed
- [x] 2.4 Update `wiki/contributing/backend/History-Store.md` with the new column, the new table and the links file. Verify that `python scripts/check_docs.py` passes.
  result: `scripts/check_docs.py` -> docs check passed, exit 0

## 3. Lineage hook and installer

- [x] 3.1 Write `hooks/ledgerScripts/Register-SessionLineage.ps1`. It takes `-LinksFile` and does three things:
  - appends `export LEDGER_PARENT_SESSION=<session_id>` to `CLAUDE_ENV_FILE` when that variable is set;
  - appends one JSON link line when an inherited, well-formed parent id differs from its own;
  - prints nothing and exits 0 on every path.

  Verify with a new `api/tests/test_lineage_hook.py` in the style of `test_relay_hook.py`. It feeds mock stdin and env to the script and covers four cases: top-level, child, own id inherited, and an unwritable env file or links file.
  result: pytest tests/test_lineage_hook.py tests/test_terminal_host_sessions.py -> 44 passed, 0 failed
- [x] 3.2 Add `-IncludeLineage` to `hooks/Install-ClaudeHooks.ps1` and its removal to `Uninstall-ClaudeHooks.ps1`. Install copies the script, registers a `SessionStart` hook with the resolved `-LinksFile`, and is safe to repeat. Uninstall leaves the links file. Verify with cases added to `api/tests/test_hook_install.py` against a mock settings file.
  result: pytest tests/test_hook_install.py -> 28 passed, 0 failed, including 9 new lineage cases
- [x] 3.3 Add `-LineageHook ask|yes|no` to `Install-Ledger.ps1`. The installer explains up front what the hook changes, as the installer delta says, and points `-LinksFile` at the stable copy's history folder when one is installed. Verify with cases in `api/tests/test_install_ledger.py` for accept, decline and a stable copy.
  result: pytest tests/test_install_ledger.py -> 24 passed, 0 failed, including accept, decline, up-front text, re-run and stable-copy cases
- [x] 3.4 Add `LEDGER_PARENT_SESSION` to `PARENT_SESSION_MARKERS` in `api/app/terminal_host/sessions.py`. Verify with a test in `api/tests/test_terminal_host_sessions.py` that the terminal session environment no longer carries it.
  result: pytest tests/test_terminal_host_sessions.py -> passed within 44 passed, including the new LEDGER_PARENT_SESSION case
- [x] 3.5 Document the hook, its env-file dependency and its startup cost in `hooks/README.md` and `wiki/contributing/services/Hooks.md`, and the new switch in `wiki/contributing/Setup-And-Run.md`. Verify that `python scripts/check_docs.py` passes.
  result: `scripts/check_docs.py` -> docs check passed

## 4. API, MCP and delete

- [x] 4.1 Add `parent_session_id`, `subagent_count` and `child_count` to session list rows, and `subagents` (tree), `children`, `parent` and `total_with_children` to session detail, in `api/app/schemas/sessions.py` and `api/app/services/session_service.py`. Make the list leave out sessions whose parent exists in either store, so its total and paging count top-level sessions and orphans only. Add `version` to the detail recap. Verify with API tests in `api/tests/test_api_data.py`:
  - the $2.00 + $0.40 = $2.40 total;
  - a child missing from the list while its parent is listed;
  - an orphan listed top-level;
  - the recap carrying `first_prompt` and `version`.
  result: pytest tests/test_api_data.py tests/repositories/test_session_lineage_store.py tests/test_mcp_endpoint.py -> 181 passed, including the $2.40 total, a child absent from the list, a top-level orphan, and a recap with `first_prompt` and `version`
- [x] 4.2 Add `GET /api/sessions/{id}/helpers`, which returns subagents and child summaries from SQLite only. Verify with a route test, and one that a malformed id is refused.
  result: pytest tests/test_api_data.py -> 3 route tests passed: helpers with no transcript read, malformed id 422, unknown session 404
- [x] 4.3 Return the parent id in MCP `list_sessions` and the parent, subagents and children in `get_session`. Verify with cases in `api/tests/test_mcp_tools.py` for the mcp-server delta scenarios.
  result: pytest tests/test_mcp_tools.py tests/repositories/test_claude_transcripts.py tests/test_layers.py -> 53 passed, including MCP cases for a child with its parent id and for parent, subagents and children
- [x] 4.4 Make `delete_transcript` also remove the session's `<session id>/` folder and its subagent rows in both stores. Verify with tests in `api/tests/repositories/test_claude_transcripts.py`: the folder is gone, and a child of the deleted session lists as an orphan in a top-level row.
  result: pytest tests/repositories/test_claude_transcripts.py -> passed within the 53 above: folder removed, subagent rows gone in both stores, child listed as a top-level orphan
- [x] 4.5 Update `wiki/contributing/backend/API-Routes.md` and `wiki/contributing/backend/MCP-Server.md`. Verify that `python scripts/check_docs.py` passes.
  result: `scripts/check_docs.py` -> docs check passed

## 5. Sessions page

Build this group to the Manage Sessions boards on the Ledger Pages canvas. Design decisions are recorded in design.md ("UI follows the Manage Sessions design"). Leave the open questions listed there as the spec states them.

- [x] 5.1 Add the new list and detail fields (including recap `version`) and a `useSessionHelpers` query to `web/src/api/`. Verify with Vitest tests of the query against a mocked response.
  result: `npx vitest run src/api/queries.test.tsx` -> 49 passed, 0 failed, including 3 new `useSessionHelpers` / `useChildSessionsCost` tests against mocked responses
- [x] 5.2 In `web/src/components/sessions/AllList.tsx`, set the columns to Project, Title (widest, two lines), Updated, Messages, Cost, Context, Model, Branch, Worktree, Status and Actions, removing Session ID, Started and CLI version. Then add the following, following the design:
  - the expand control;
  - helper rows in the same table (cost under Cost with estimates marked, model under Model, start time under Updated);
  - nested subagents shown with no further control;
  - child sessions folding with their own control;
  - the "Total with children" row only when there are child sessions.

  Verify with `AllList.test.tsx` cases for the web-dashboard delta scenarios "Columns", "Expand a session", "Nested subagent shows without a second expand", "Expand a child", "Session with no helpers", "Total with a child" and "Subagents only, no total row".
  result: `npx vitest run src/components/sessions/AllList.test.tsx` -> 16 passed, covering Columns, Expand a session, Session with no helpers, Nested subagent, Expand a child, Total with a child and Subagents only; `npx vitest run src/components/list src/pages/SessionsPage` -> 21 passed
- [x] 5.3 Rework `SessionDialog.tsx` into the session card:
  - First prompt and Last message cut to three lines with an ellipsis and the full text in a tooltip;
  - Session ID, Started and CLI version;
  - stats grouped as When, Size and Cost, with Total with children as the headline when there are children;
  - a Helpers section folded by default;
  - a "Started by" link on a child's card.

  Update the estimated-cost tooltip text to cover subagents. Verify with `SessionDialog.test.tsx` cases for "Open from All", "Long first prompt is truncated", "Total with children is the headline", "Helpers start folded", "Started by link" and "Estimated cost includes subagents".
  result: `npx vitest run src/components/sessions/SessionDialog.test.tsx src/lib/format.test.ts` -> 34 passed, covering Open from All, Long first prompt, Total with children headline, Helpers start folded, Started by link and the subagent estimate tooltip; `npx tsc --noEmit` -> no errors
- [x] 5.4 Update `wiki/contributing/frontend/Sessions-Page.md`. Verify that `python scripts/check_docs.py` passes.
  result: `scripts/check_docs.py` -> docs check passed

## 6. Integration checks

- [x] 6.1 Run `cd api; pytest`, `cd api; pytest ../scripts/tests`, `cd web; npm test` and `cd web; npm run build`, one at a time, and verify that each exits 0.
  result: api pytest -> exit 0, 1749 passed; scripts/tests -> exit 0, 43 passed (on the default temp folder; a run with --basetemp under the git-ignored .scratch/ failed one git-ignore test, as expected); npm test -> exit 0, 628 passed; npm run build -> exit 0
- [x] 6.2 With `HOME` pointed at a mock projects folder under `.scratch/`, holding a session with a nested subagent and a links file for a two-level child chain, start the API and verify three things:
  - `GET /api/sessions/{id}/helpers` returns the expected tree;
  - the Overview total counts each session once;
  - the Sessions page expands the chain, and the child has no top-level row.
  result: mock root under `.scratch/it/`, API :8597 and Vite :8598 -> helpers returned subagent A with B nested and the child chain; parent cost 2.75, `total_with_children` 14.75, Overview total $14.75 over 3 sessions as expected; `GET /api/transcripts` total 1; Sessions page showed 1 top-level row, expanded to A, B nested, the folded child, the grandchild after expanding it, and a $14.75 total row

## Workflow follow-up

- Run `/jois-code:review` on the branch before opening the PR.
- Archive the change with `/opsx:archive` after it merges, syncing the deltas into the main specs.
