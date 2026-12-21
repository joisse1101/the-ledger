# api/ — FastAPI backend

Run everything from this folder (`pyproject.toml` is here). Use `.venv\Scripts\python.exe`.

| Working on | Read |
|---|---|
| `api/app/repositories/`, SQLite snapshot | [Backend: data layer](../wiki/contributing/backend/Data-Layer.md) |
| `history.db`, `backup_history.py` | [Backend: history store](../wiki/contributing/backend/History-Store.md) |
| Routes in `api/app/routers/` | [Backend: API routes](../wiki/contributing/backend/API-Routes.md) |
| `api/app/core/security.py`, locality, token | [Backend: security](../wiki/contributing/backend/Security.md) |
| `api/app/core/log_*.py`, request ID, log records | [Backend: logging](../wiki/contributing/backend/Logging.md) |
| Pending prompts, Remote mode | [Backend: live sessions and prompts](../wiki/contributing/backend/Live-Sessions-And-Prompts.md) |
| `api/app/domain/overview_stats.py`, `api/app/domain/transcript_query.py` | [Backend: stats and queries](../wiki/contributing/backend/Stats-And-Queries.md) |
| Test layout | [Testing](../wiki/contributing/Testing.md) |

## Local rules

- Tests use the `isolated_db` fixture (`~/.claude.json`, `~/.claude/projects/`).
- Layers in `app/`: `routers` (HTTP only) -> `services` (rules, raise `api/app/services/errors.py`) -> `repositories` / `domain` -> `core`; `schemas` shape JSON,
  `infra` wraps the OS, Docker and QR; `deps.py` holds the shared singletons. Imports point downward only;
  `api/tests/test_layers.py` fails the build when one doesn't.
- Run the server with `python -m app` from `api/`. `backup_history.py` stays
  at the `api/` root: the scheduled task runs it by path.
- Delete routes and Remote-mode switching check `is_local` in the route.
- No `CORSMiddleware`; the frontend only calls relative `/api` paths.
- `api/` runs `hooks/scripts/Open-ClaudeRepoWindow.ps1` for open-repo, so keep that path stable.
- Docs: `python scripts/check_docs.py` (from the repo root) checks `wiki/` and every `CLAUDE.md`. Update the wiki page when a
  route or module changes.
