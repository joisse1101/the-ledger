# Tasks

## 1. Model pricing

- [x] 1.1 In `api/app/repositories/db/scanner.py`, turn the `_MODEL_PRICING` values into a `NamedTuple` with required `input`, `output` and `cache_read` fields, fill every row from the table in design.md (this adds `claude-opus-5-6` and `claude-sonnet-5-6`), price cache reads in `_message_cost` with `cache_read`, and remove `_CACHE_READ_MULTIPLIER`. Keep the Haiku 5.5 long-prompt comment and the two cache-write multipliers. Verify that every row matches design.md and that a search of `api/` finds no `_CACHE_READ_MULTIPLIER`.
- [x] 1.2 In `api/tests/repositories/test_claude_db.py`, add tests for each scenario of "Cost estimates use each model's own prices": the exact input and output cost of both new models through a transcript scan with no unpriced model, the cache-read cost of the five models named in the spec, and a Sonnet 5.6 subagent's cache-read cost. Keep the existing pricing tests unchanged. Verify that the new tests cover all four scenarios; they run in 2.1.
- [x] 1.3 Docs task: modified `wiki/contributing/backend/Data-Layer.md`. Say that `_MODEL_PRICING` holds each model's input, output and cache-read price in dollars per million tokens, that cache writes use shared multiples of the input price, and that a new model needs all three prices. Verify: `python scripts/check_docs.py` passes from the repo root.

## 2. Integration check

- [x] 2.1 Create `api/.venv` in this worktree if it is missing and install the development requirements into it. Then run the full Python test suite from `api/` with that `.venv` and pytest's default temp folder. Verify that it exits with code 0.
