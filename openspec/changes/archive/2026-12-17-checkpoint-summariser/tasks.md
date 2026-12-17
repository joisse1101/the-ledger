## 1. Setting

- [x] 1.1 Add `core/checkpoint_settings.py`, store, service, router and schema for `checkpoints.interval_hours`; tests
- [x] 1.2 Settings card control with the plan-usage note; Vitest

## 2. Headless exclusion

- [x] 2.1 Add `core/headless.py`; skip its folder in the session scanner and the live registry reader; tests
- [x] 2.2 Make the lineage/terminal, relay and chime hooks exit when `LEDGER_HEADLESS` is set; tests

## 3. Summariser

- [x] 3.1 Add `infra/claude_cli.py` with injected run; tests that mock the subprocess
- [x] 3.2 Add `services/checkpoint_service.py` (select, summarise, failed state, retry, session note); tests
- [x] 3.3 Add `checkpoint_loop.py` and start it in the lifespan; tests

## 4. API, MCP and UI

- [x] 4.1 Add the retry route; route tests
- [x] 4.2 Add MCP `log_checkpoint`; tests
- [x] 4.3 Retry button on the Timeline failed notice; Vitest

## 5. Docs and verification

- [x] 5.1 Update wiki pages and specs; run `python scripts/check_docs.py` and `openspec validate checkpoint-summariser`
- [x] 5.2 Run targeted tests, ui-reviewer at 1440 px
