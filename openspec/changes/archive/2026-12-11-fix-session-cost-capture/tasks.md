# Tasks

## 1. Placeholder cost totals

- [x] 1.1 In `api/app/repositories/db/scanner.py`, make `_scan_transcript_file` keep a `cost-state` total as exact only when it is above $0 or its `modelUsage` has an entry. Verify with the new tests in 1.2.
- [x] 1.2 In `api/tests/repositories/test_claude_db.py`, add tests for the four scenarios in `specs/session-lineage/spec.md` ("A placeholder cost total is not an exact cost"): placeholder with activity ($2.00 + $0.50 subagents = $2.50, estimated), real total kept ($2.00, exact, subagents not added), a real total followed by a later placeholder (estimated), placeholder with no activity ($0.00, estimated, `cost_state_flagged` false). Build them with the file's own helpers (`_cost_state`, which gains a `model_usage` keyword, `_sonnet_turn`, `_session_with_main`, `_write_subagent`) after the existing subagent cost tests. Keep the existing non-zero-total-without-`modelUsage` tests passing. Verify with `cd api; pytest tests/repositories/test_claude_db.py -k "cost or placeholder"`.
- [x] 1.3 Update the `cost` paragraph under "What the parsing derives" in `wiki/contributing/backend/Data-Layer.md` (the "clean one" sentence): say the last `cost-state` line is trusted only when it is a running total, and a zero total with no per-model usage makes the session estimated, even after an earlier real total. Verify with `python scripts/check_docs.py` from the repo root.

## 2. Placeholder responses

- [x] 2.1 In `scanner.py`, skip `<synthetic>` before the price lookup in both pricing loops (the session loop in `_scan_transcript_file` and the loop in `_parse_subagent_file`), through one shared check beside `_message_cost` that the model-turn counts and `_context_tokens` also use. Verify with the new tests in 2.2.
- [x] 2.2 In `api/tests/repositories/test_claude_db.py`, add the three scenarios of "A placeholder response is not an unpriced model" (the `<synthetic>` turn has all-zero usage; use `mock-model-x` for the unrecognized model): a session with a `<synthetic>` response, a subagent with one (the session also names none), and a real unrecognized model next to a `<synthetic>` response (only the real one is named). Verify with `cd api; pytest tests/repositories/test_claude_db.py -k "synthetic or unpriced"`.
- [x] 2.3 In `wiki/contributing/backend/Data-Layer.md`, add a sentence that `<synthetic>` responses are skipped and never named in `unpriced_models`, in the same paragraph as 1.3. Verify with `python scripts/check_docs.py`.

## 3. Integration check

- [x] 3.1 Run the full API suite from `api/` with the default temp folder (not `--basetemp .scratch`) and `cd api; pytest ../scripts/tests`. Verify both exit 0.
- [x] 3.2 Run `openspec validate fix-session-cost-capture --strict` and verify it passes.
- [x] 3.3 Rebuild the observed broken transcript shape as a mock under `.scratch/` (two early `cost-state` lines with total 0 and empty `modelUsage`, priced Opus-class turns after them, one `<synthetic>` response, two subagent files), scan it with `scanner.scan_transcripts` through the venv, and verify the session is `estimated` at the summed cost, names no unpriced model, and includes the subagent spend. Remove the mock afterwards.

## Workflow follow-up

- Archive the change after review, which folds the two new requirements into `openspec/specs/session-lineage/spec.md`.
