## Why

The Timeline, checkpoints, handovers and flagged issues of issue #147 need somewhere durable to keep what the Ledger writes about a session, and one read API the Timeline view can draw from. `ledger.db` is rebuilt on every start, so the data must live in `history.db`. This change is the second of nine: it adds the storage, the Timeline read API and the write functions later changes call. It draws no UI.

## What Changes

- Add four tables to `history.db`, additively (an older file is upgraded in place, no existing column changes): checkpoints, handovers (a pointer plus the text), flagged issues, and links between issues and sessions. `ledger.db` is untouched.
- Add a repository, a service and a router for them.
- Add `GET /api/timeline`: one card per session with the first prompt as "why", the latest checkpoint, the flag count and the typed session status from change 1. Filters: range (day, week, month) or chosen months, project, status (`all`, `ongoing`, `completed`, `handed-over`) and flagged only. The response also carries counts per status.
- Add write routes and service functions that later changes call: add a checkpoint, save a handover, create a flagged issue, link a session to an issue, change an issue's status; plus list routes for checkpoints, the handover and issues. Writes accept loopback requests only.

## Capabilities

### New Capabilities
- `session-log`: the stored checkpoints, handovers and flagged issues, and the Timeline read API.

### Modified Capabilities
- `transcript-history`: `history.db` also holds the session-log tables, and they are never wiped.

## Impact

- API: `api/app/repositories/db/connection.py` (schema), new `repositories/session_log_store.py`, new `domain/timeline.py`, `services/session_log_service.py`, `schemas/session_log.py`, `routers/session_log.py`, `main.py` (router list).
- Tests: repository, domain, service and route tests.
- Docs: wiki History-Store, Data-Layer, API-Routes.
- No web, widget or MCP change.
