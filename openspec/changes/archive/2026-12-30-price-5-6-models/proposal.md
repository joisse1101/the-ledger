# Proposal

## Why

Claude Opus 5.6 and Claude Sonnet 5.6 are missing from the app's pricing table, so their turns add nothing to an estimated cost and the models are named as unpriced. The app also charges cache reads at 10% of the input price for every model, while newer models charge 5% or 2.5%, so estimates for cache-heavy sessions on those models are too high.

## What Changes

- Price Claude Opus 5.6 ($4 input / $20 output per million tokens) and Claude Sonnet 5.6 ($2 / $10).
- Price cache reads at each model's own rate instead of one shared rate:
  - Opus 5.6 and 5.5: $0.20 per million tokens
  - Sonnet 5.6 and 5.5: $0.10
  - Fable 5.2: $0.20
  - Fable 5.1 and Mythos 5.1: $0.25
  - every other model in the table: unchanged, 10% of its input price
- Estimated costs of sessions and subagents on Opus 5.5, Sonnet 5.5, Fable 5.2, Fable 5.1 and Mythos 5.1 go down where they include cache reads. Exact costs, reported by Claude Code, do not change.

Not in this change:

- Haiku 5.5's higher price for prompts over 100K tokens, which stays unmodelled.
- Recalculating a stored estimate whose transcript file no longer exists.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `session-lineage`: adds a requirement that cost estimates, for a session's main thread and its subagents, use each model's own input, output and cache-read prices.

## Impact

- `api/app/repositories/db/scanner.py`: the pricing table and the per-response cost calculation.
- `api/tests/repositories/test_claude_db.py`: pricing tests.
- No change to API responses, the database schema, the frontend, the widget or dependencies.

Wiki pages:

- modified `wiki/contributing/backend/Data-Layer.md`
