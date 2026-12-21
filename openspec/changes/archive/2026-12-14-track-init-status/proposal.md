# Proposal

## Why

The toolkit's `/jois-init:opsx` and `/jois-init:docs` templates change over time, and today the only way to find projects that still carry old guidance is to open each one and re-run init. The toolkit now ships a read-only, token-free check (toolbox PR #192, issue #189) that answers this per project and command, so the Projects page can show the answer for every project at once (issue #143).

## What Changes

- The Projects list gains two columns, **OpenSpec** and **Docs**, each showing one of: Up to date, Outdated, Not set up, No OpenSpec (or No wiki), Unknown.
- A new endpoint `GET /api/projects/init-status` runs the installed check for every known project and both commands, and returns each status with its block list. It takes no parameters, so it never runs in a folder named by a request.
- The Ledger finds the check at a fixed path in the Claude config folder (`~/.claude/skills/jois-init-docs-templates/check/check_init.py`), with no setting. When the check is missing, fails, times out or prints something unreadable, the status is Unknown.
- The results are cached for a few minutes, and the manual refresh drops the cache, as it does for the repo counts.
- The frontend loads the statuses through their own query, so the table renders first and shows `--` until they arrive.
- The project's detail panel lists, per command, the blocks that are stale or missing, by file, so the user knows what a re-init will change.
- Nothing on the page writes to a project. The statuses show on remote devices too.

## Capabilities

### New Capabilities

- `project-init-status`: the per-project OpenSpec and Docs init statuses on the Projects page, where they come from, how they are cached and refreshed, and the stale-block list in the detail panel.

### Modified Capabilities

None. The repo-info columns and their refresh behavior in `project-repo-info` do not change; the new columns follow the same pattern under their own capability.

## Impact

- Backend: a new `api/app/infra/init_check_cli.py` (runs the script), `api/app/services/project_init_service.py` (cache and fan-out), a route in `api/app/routers/projects.py`, a schema helper in `api/app/schemas/projects.py`, and a cache clear in `POST /api/refresh` (`api/app/routers/meta.py`).
- Frontend: types in `web/src/api/types.ts`, `useProjectInitStatus()` and refresh invalidation in `web/src/api/queries.ts`, two columns in `ProjectsList.tsx`, a block list in `ProjectDetailPanel.tsx`.
- Dependencies: none new. The check is a Python script, standard library only, run with the backend's own interpreter. Machines without the toolkit installed see Unknown.
- Wiki pages: `wiki/contributing/frontend/Projects-Page.md`, `wiki/contributing/backend/API-Routes.md`, `wiki/User-Guide/Projects.md`.
