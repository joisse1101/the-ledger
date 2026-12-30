# Design

## Context

See proposal.md for why. `_MODEL_PRICING` in `api/app/repositories/db/scanner.py` maps a model id to an `(input, output)` tuple. `_message_cost` multiplies the input price by three shared constants for cache reads, 5-minute cache writes and 1-hour cache writes. The session scan and the subagent scan both call `_message_cost`, so one fix covers both.

## Goals / Non-Goals

**Goals:**

- A model cannot be added to the table without stating its cache-read price.

**Non-Goals:**

- Prices that depend on prompt length, date or speed mode.
- Loading prices from a file or a service.

## Decisions

**Store the cache-read price in dollars, as a required third field.** The table's values become a small `NamedTuple` with `input`, `output` and `cache_read`, all in dollars per million tokens. Dollars match how the prices are published, so a row can be checked at a glance. Alternatives:

- An overrides map beside the shared 10% rate is a smaller diff, but a new model silently gets the wrong rate when nobody adds the override. That is how the current error arose.
- A per-model multiplier needs a calculation to check against the published price.

**Keep the cache-write multipliers shared.** 1.25 times (5-minute) and 2 times (1-hour) the input price hold for every model in the table. `_CACHE_READ_MULTIPLIER` is removed.

**Prices come from the `claude-api` reference** (model table cached 2026-12-10), as for earlier models:

| Model | Input | Output | Cache read |
|---|---|---|---|
| `claude-fable-5-2` | 8.00 | 40.00 | 0.20 |
| `claude-fable-5-1` | 10.00 | 50.00 | 0.25 |
| `claude-mythos-5-1` | 10.00 | 50.00 | 0.25 |
| `claude-fable-5` | 10.00 | 50.00 | 1.00 |
| `claude-opus-5-6` | 4.00 | 20.00 | 0.20 |
| `claude-opus-5-5` | 4.00 | 20.00 | 0.20 |
| `claude-opus-5` | 5.00 | 25.00 | 0.50 |
| `claude-opus-4-8` | 5.00 | 25.00 | 0.50 |
| `claude-opus-4-7` | 5.00 | 25.00 | 0.50 |
| `claude-opus-4-6` | 5.00 | 25.00 | 0.50 |
| `claude-sonnet-5-6` | 2.00 | 10.00 | 0.10 |
| `claude-sonnet-5-5` | 2.00 | 10.00 | 0.10 |
| `claude-sonnet-5` | 2.00 | 10.00 | 0.20 |
| `claude-sonnet-4-6` | 3.00 | 15.00 | 0.30 |
| `claude-haiku-4-5` | 1.00 | 5.00 | 0.10 |
| `claude-haiku-5-5` | 0.10 | 0.50 | 0.01 |

## Risks / Trade-offs

- [Users see past estimates drop] → This is the correction. The pull request says so.
- [A session whose transcript was deleted keeps its old estimate] → Accepted. The history store holds only the total, not the token counts needed to recalculate it.
- [Prices change later] → The table is still maintained by hand. An unknown model is still named in the cost tooltip.

## Migration Plan

No migration step. Transcripts still on disk are priced again when the backend restarts and rescans. The history store takes the new values at its next daily backup. To roll back, revert the commit and restart.
