# Design

## Context

See proposal.md for the motivation. The command was added by commit `54c5b045` (#181) together with `save_handover` and the rule that a handover saved during a turn does not close itself. That commit's diff shows what each file gained, so it is the guide for what to take out, but it must not be reverted.

## Goals / Non-Goals

**Goals:**
- No code, script, test, spec or wiki page knows the command, except archived changes and this one.
- One rule decides whether a Claude run can start on a session.

**Non-Goals:**
- No change to `save_handover`, `save_from_session`, `handover_files.py`, the pickup rule or the `handovers.source` column.
- No mention of the toolkit's skill on the page or in the wiki. The toolkit documents it.
- No code that finds or deletes an installed copy.

## Decisions

**D1. Take the reason from `claudeCallBlockReason`.** `choicesFor` in `flagDialog.ts` has its own `blockReason`, which differs from `claudeCallBlockReason` in `sessionStatus.ts` only by letting a running turn through. With that exception gone the two are equal, so `choicesFor` calls the shared one, and `blockReason`, its two constants and `isTurnRunning` go. Keeping both was rejected, because they could drift apart.

**D2. `handOverOff` reads the server's reason first again.** The early return for a running turn goes. The Try again button on a Timeline card already follows `handOver.off`, so it needs a test and no code.

**D3. Remove the page's use of the flag before the backend's field.** Each commit then builds and passes its tests. The `Meta` type goes with the field.

**D4. Nothing replaces `test_handover_skill.py`.** It held the skill's headings and length limit to the Ledger's. The toolkit has its own test of the skill. `save_handover` still refuses a file that is too long and names the limit, so a mismatch shows as a clear error.

**D5. The hook scripts go back to one early exit.** `$changesSettings` existed only because the command could be installed without touching `settings.json`. `Uninstall-ClaudeHooks.ps1` loads `Ledger-Common.ps1` only for the skill helpers, so that line goes too when nothing else there uses it.

**D6. The upgrade text lives in the pull request.** GitHub generates the release notes from pull request titles and the repo has no changelog. A wiki note would also break the goal that no page names the command.

## Risks / Trade-offs

- [An unattended install passes `-HandoverCommand` and fails] → The upgrade text says to remove it. An ignored switch was rejected, because it would keep the name alive.
- [A user has no toolkit and loses the way to hand over during a turn] → Accepted in issue #182. The reason says to wait until the turn ends.
- [The search for leftovers gives a false pass] → Git Bash rewrites an argument that starts with `/`, so `/handover\b` can find nothing. The check uses `[/]handover\b`.
- [Shared code is removed with the command] → `InfoIcon`, `ArrowIcon`, `extraActions` and `confirmTipHidden` have other users and stay.

## Migration Plan

The user removes an installed `/handover` before merging, with the uninstall script of a version that still has the option, or deletes the folder by hand afterwards. There is no data change. A rollback is a revert of this change.
