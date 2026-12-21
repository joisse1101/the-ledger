# Proposal

## Why

The Sessions page shows a wrong cost for some real sessions. One live Opus 5.5 session with 324 real turns and 32 subagents shows $0.00 "exact", while its subagents alone cost $63.63. The `<synthetic>` placeholder is also reported as an unpriced model on 63 sessions, so they get an estimate asterisk and a "doesn't recognize this model" tooltip for something that is not a model.

## What Changes

- **Placeholder cost totals**: the scanner trusts the last `cost-state` line in a transcript as an exact cost. A line written before any model call (total $0, no per-model usage) is a placeholder, not a running total. It stops counting as exact, and the session falls back to the estimate: its own priced turns plus its subagents.
- **`<synthetic>` placeholder responses**: Claude Code writes these itself with all-zero usage. They are skipped when pricing, for the main thread and for subagents, so they are never named as an unpriced model.
- Wiki and spec text are updated to match.
- No change to any session whose total is a real running total. Other "exact" sessions with subagents keep their cost.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `session-lineage`: adds two requirements. A placeholder `cost-state` total is not an exact cost. A `<synthetic>` placeholder response is not an unpriced model. The existing requirements on exact and estimated cost are unchanged.

## Impact

- Code: `api/app/repositories/db/scanner.py` (the cost choice in `_scan_transcript_file` and the two pricing loops), plus its tests in `api/tests/test_api_data.py`.
- Docs: `wiki/contributing/backend/Data-Layer.md` (the "What the parsing derives" section).
- Data: after the next scan, affected live rows change from $0 to the estimate and lose the false asterisk. Rows already copied into `history.db` for pruned sessions keep their old value. Sessions whose transcript is still on disk are corrected by the next backup run.
- Out of scope: backing up full transcripts, the 55 sessions with an empty model name, and a stale `claude-haiku-5-5` flag on one old session (a rescan should clear it).
