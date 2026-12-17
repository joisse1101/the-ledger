## 1. Storage

- [x] 1.1 Add `ensure_log_schema` (four tables, indexes), run by `connect_history` only; test upgrade in place and that `ledger.db` has no log tables
- [x] 1.2 Add `repositories/session_log_store.py`: checkpoints, handovers, issues, links, flag counts; tests

## 2. Domain and service

- [x] 2.1 Add `domain/timeline.py`: window, status filter, card assembly, counts; unit tests
- [x] 2.2 Add `services/session_log_service.py`: timeline, add checkpoint, save handover, create issue, link, update, lists; tests including validation and not-found

## 3. API

- [x] 3.1 Add `schemas/session_log.py` and `routers/session_log.py`, register in `main.py`; route tests including loopback-only writes and filters

## 4. Docs and verification

- [x] 4.1 Update wiki History-Store, Data-Layer, API-Routes and the specs; run `python scripts/check_docs.py` and `openspec validate session-log-store`
- [x] 4.2 Run the targeted tests (new files, `test_layers.py`, `test_session_lineage_store.py`, `test_claude_db.py`)
