# Design

## Context

See proposal.md for why. In `scanner.py`, `_scan_transcript_file` keeps the last `cost-state` line it reads (`totalCostUSD`, `hasUnknownModelCost`) and also sums each unique message's cost with `_message_cost`. A session is `exact` when a total exists and no unknown-model flag is set, otherwise `estimated`. `_add_subagent_spend` adds subagent estimates only to estimated rows, because an exact total is assumed to include them. The scan also runs through `_scan_subagent_file` for subagents, with the same pricing loop.

Observed in the broken transcript: two `cost-state` lines, both near the top of a 1,275-line file, both `totalCostUSD: 0` with empty `modelUsage` and `hasUnknownModelCost: false`. Nothing was written after them although 324 priced turns followed. Seven other exact sessions with subagents checked out: their total is at least their subagents' cost.

## Goals / Non-Goals

**Goals:**
- A placeholder total never becomes an exact cost.
- `<synthetic>` is never priced or named as unpriced, in the main thread or in subagents.
- Sessions with a real running total produce the same cost as before.

**Non-Goals:**
- Detecting a stale non-zero total (a total that stopped growing). No example of one was found.
- Changing the pricing table or the empty-model sessions.
- Any frontend change: the asterisk and tooltip already follow `cost_source` and `unpriced_models`.

## Decisions

**Placeholder test: total is 0 and `modelUsage` is empty or missing.** The line is kept as the exact cost when the total is above zero or `modelUsage` has an entry. Alternatives: reject any `$0` total (would also reject a truthful $0 with usage recorded, though that is rare and harmless) or compare against the recomputed sum and prefer the larger (hides real disagreements and needs a tolerance). The chosen test matches the one observed signature and cannot touch a non-zero total.

**Fall back to the existing estimate path.** A rejected line leaves the row `estimated`, so the existing code sums the session's own turns and `_add_subagent_spend` adds the subagents. Nothing new is needed there. `cost_state_flagged` stays false, so the tooltip says Claude Code has not yet reported a final cost, which is accurate.

**Skip `<synthetic>` before the price lookup.** Both pricing loops add the model to `unpriced_models` when `_message_cost` returns None. Each loop gets the same `<synthetic>` guard the model-turn count already has, one shared check so the two loops cannot drift. Alternative: add `<synthetic>` to the pricing table at $0, which would make it look like a real model and hide it from the unpriced list only by accident.

**The last line decides.** The test applies once, to the last `cost-state` line, not to each line as it is read. A placeholder written after a real total means a new process started from zero, so the earlier total misses the later turns. Skipping placeholders while reading would keep the earlier total as "exact" and too low. The check stores `modelUsage` beside the total.

**One shared model check.** A `_PLACEHOLDER_MODEL` constant and an `_is_real_model()` helper sit beside `_message_cost`. The two pricing loops, the model-turn counts and `_context_tokens` all use it.

## Risks / Trade-offs

- A later cost-state line with a non-zero total smaller than the true spend (a per-process total after a resume) still passes as exact. An Opus advisor suggested marking any total stale when priced main-thread turns follow the last `cost-state` line; it would catch this case too but is a wider rule that needs a check against a finished resumed transcript first → left as a follow-up, not done here.
- Rows already in `history.db` that list `<synthetic>` keep it until their transcript is scanned again; pruned sessions keep it.
- A placeholder-looking line on a session whose cost is truly $0 becomes an "estimate" of $0 with an asterisk → harmless, the amount is the same.
- A pruned session already stored in `history.db` with $0 keeps it, because the backup rewrites rows only from transcripts still on disk → accepted, and stated in the wiki page.
- Costs for live sessions that were wrongly $0 jump to a real figure after the next scan → expected, and the point of the fix.
