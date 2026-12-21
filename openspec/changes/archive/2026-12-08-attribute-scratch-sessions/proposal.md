# Proposal

## Why

Evaluations and spikes start Claude Code sessions in throwaway folders such as `<repo>/.scratch/<case>`.
The app counts a session under its repo only when it started in a worktree folder; any other session
whose transcript folder is not a known project takes the last folder of its working directory as its
project name. So every scratch case (`orders-api`, `smoke`, `probe-01`, `ctl-a`, ...) shows up as a
project of its own: in one real install, 20 of 31 project names held nothing but scratch sessions,
while the Projects page listed 14 projects. The path already names the owning repo; the app just
does not use it.

## What Changes

- Add a second Settings list, **scratch folders**: folders inside a repo, such as `.scratch`, that
  hold throwaway test or spike runs. It applies to every repo, is validated like the worktree-folder
  list, and starts with `.scratch`, which the user may remove.
- A session that started in `<repo>/<scratch folder>/<name>` counts toward `<repo>` everywhere in
  the app (Overview figures and charts, Projects charts, session lists, live sessions, MCP tools) and
  never appears as a project named `<name>`.
- On a project's own charts such a session is grouped under its own label, `scratch <name>`, never
  `wt <name>` and never merged with a branch or worktree of the same name.
- When a path holds both a worktree folder and a scratch folder, the one closer to the repo root
  decides, so `<repo>/.trees/run-1/.scratch/case` stays a session of worktree `run-1`, as it is today.
- The durable history store records each session's scratch run and keeps the attribution after its
  transcript file is pruned. Saving the list, and every start, reconciles stored rows with it, both
  ways.
- Deleting a project also deletes its scratch sessions' transcripts, as it does for its worktree
  sessions. A Claude Code project entry that lies in a scratch folder is not listed as a project.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `dashboard-settings`: adds the scratch-folder list, its validation and its `.scratch` default.
- `web-dashboard`: sessions in a scratch folder count toward their repo, carry a `scratch <name>`
  work stream on the project's charts, and are deleted with their project.
- `transcript-history`: the durable store keeps each session's scratch run and reconciles it with
  the saved scratch-folder list.

## Impact

- Backend: `api/app/core/worktrees.py` (matching a session to its repo across both folder lists),
  `api/app/repositories/settings_store.py`, `api/app/services/settings_service.py`,
  `api/app/routers/settings.py` and `api/app/schemas/settings.py` (the new list in
  `GET`/`PUT /api/settings`, an additive field), `api/app/repositories/db/` (scanner, paths,
  history reconciliation, a new additive `scratch` column in both stores), and
  `api/app/domain/overview_stats.py` (the `scratch <name>` work stream).
- Frontend: `web/src/pages/SettingsPage.tsx` (a second folder card), `web/src/api/types.ts` and
  `web/src/api/queries.ts`.
- Docs: `wiki/User-Guide/Settings.md`, `wiki/User-Guide/Projects.md`, `wiki/contributing/backend/Data-Layer.md`,
  `wiki/contributing/backend/History-Store.md`, `wiki/contributing/backend/API-Routes.md`.
- No new dependency. Existing settings files and history stores keep working: the new key and column
  are additive and default safely.
