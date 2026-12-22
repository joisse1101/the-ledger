## Context

See proposal.md for the motivation. Today the only place that starts `claude` is `api/app/infra/claude_cli.py` (`ClaudeCli.ask`); `checkpoint_service` and `handover_service` call it through a module-level `cli` that tests replace. Two loops (`checkpoint_loop.py`, `handover_loop.py`) call `run_due` on a timer. The Retry routes already run Claude at once with no estimate. `is_local` (loopback, no forwarding headers) is the PC-only test used by `_local_only` in `routers/session_log.py`. The web reads `useMeta().data.is_local`. The statuses change (applied before this one) defines the six statuses and, per the coordinator, an availability helper for the three Claude-style actions; this change reuses it. If it is not present at apply time, task 1.2 adds a thin function `claude_actions.availability(status)` over the typed status and the statuses change's helper replaces it later.

## Goals / Non-Goals

**Goals:** no automatic Claude call anywhere; estimate and server-enforced confirmation for the three actions; PC-only; in-flight state that survives leaving the page; a clean seam for the handover issue.

**Non-Goals:** the resume issue, trace, Copy resume prompt, token usage read-back, dollar figures, a hard output limit (`claude -p` has none), the statuses model.

## Decisions

**D1. One prompt builder per action, shared by estimate and run.** `checkpoint_service.plan(session_id)` and `handover_service.plan(session_id)` build the exact prompt and return `{model, input_tokens: ceil(len/4), reply_cap_tokens, nothing_new}`; the run calls the same builder. Alternative: a separate estimate formula; rejected, it drifts. Reply caps are the existing stored-answer limits divided by 4 (1,200 chars = 300; 8,000 chars = 2,000). Because `claude -p` has no output limit, the cap is stated in the prompt and enforced by truncation; the dialog says "up to about".

**D2. Routes.** All local-only and CSRF-protected, replacing the two `/retry` routes:
- `POST /api/sessions/{id}/checkpoints/estimate`, `POST /api/sessions/{id}/handover/estimate` -> `{model, input_tokens, reply_cap_tokens, nothing_new}`; 404 unknown; 409 with reason for a not-allowed status; 502-style `{"error": "estimate_failed", "message": ...}` (status 500) when the transcript cannot be read.
- `POST /api/sessions/{id}/checkpoints/summarise`, `POST /api/sessions/{id}/handover/write` with `{confirmed: true}` -> 202 `{run}`; 400 without the flag; 409 "Already running." or the status reason.
- `POST /api/progress-report/summarise-missing/estimate` and `.../summarise-missing` with the report's range filters plus optional `session_ids` (for Retry failed ones) -> combined estimate / 202.
- `GET` of the Timeline already returns cards; each card gains `claude: {summarise: {enabled, reason}, write_handover: {enabled, reason, again}, run: null | {action, state: running|done|failed, model, error?, finished_at?}}`. The report payload gains `missing_notes: {count, session_ids}`.
The server recomputes and never trusts a client-sent estimate (the estimate is display only). No MCP tool is added.

**D3. In-flight registry.** A small in-memory module `services/claude_run_service.py`: dict by session id (and one key for the report batch) holding the run state; `start(key, fn)` refuses when running (409), runs `fn` on a thread, records done/failed. A finished entry is kept until the next run or a restart; failure is also persisted (failed checkpoint row, `handover_failures` row) so it survives a restart. Alternative: synchronous POST with client pending state; rejected, it cannot honour "You can leave this page". Progress for the batch is `{done, total, failed: [{session_id, title, reason}]}`, polled by the report every 2 s while running (the page already polls the Timeline).

**D4. Availability.** One function, from the statuses change when present: Working, Working in background -> "A turn is running. Wait until it ends."; Needs you -> "Answer the question first."; others on. The card field, the estimate route and the run route all call it. "Nothing new" for Summarise: the card uses a cheap proxy (transcript `updated_at` later than the latest ok ledger checkpoint, no file read) and the estimate gives the exact answer, after which the dialog closes into the card's "Nothing new" line.

**D5. Handover for Ended sessions.** `handover_service._write` takes the folder from `transcript.cwd` (falling back to the live registry) and no longer needs the live item. The Handed over status of a non-live session is the statuses change's job; this change only saves the handover and records the failure.

**D6. Seam for handover-issue-and-trace.** `handover_service.write` ends with `after_handover_saved(session_id, handover) -> Optional[dict]` (a module-level function that returns None), and the 202 run result carries `issue: null`. The dialog renders an optional `extra` line from the estimate response (none now). A later change sets the hook, adds the "It also creates an issue" line and the issue-failed state.

**D7. Deletion.** Remove both loops, both settings modules, `settings_store`/`settings_service`/`routers/settings`/`schemas/settings` keys and `_validated_*`, `run_due`, `RECENT_HOURS`, `MAX_SESSIONS_PER_RUN` (checkpoint), `last_change` use. Unknown old keys in `settings.json` and in a PUT body are ignored (checked in the settings store tests). A layering test asserts `main.py` starts no task that reaches `ClaudeCli`.

**D8. Missing notes.** A finished session (Ended or Handed over) in the report range with user or assistant text and no ok checkpoint (a failed one counts as none). At most the 10 newest per press (`MAX_SESSIONS_PER_RUN` reused); the dialog says "the 10 newest of N". Runs sequentially in one thread, so a failure never blocks the others.

**D9. UI.** One shared `ClaudeRunDialog` (states: estimating, confirm, estimate failed) built on the existing dialog/`ConfirmDialog` styling; the card and the report supply the texts. Buttons are normal, not primary. The settings card is static text.

## Deviations that stay

Where the boards disagree on the wording of a Claude action, the build follows the page-level board of that state and the others are recorded in `session-and-issue-statuses/design.md` (run lines, Nothing new, handover failure wording, the MCP default of `include_ongoing`). The Summarise done line is TimelineStates 10's "Summary added to the card: checkpoint HH:MM, written by Claude Haiku. About N tokens sent.", not FlowClaudeOnRequest's "Summarised / Now: ...".

## Risks / Trade-offs

- Estimate and prompt drift -> one builder (D1).
- No real output cap -> prompt sentence plus truncation; wording "up to about".
- Shared files with changes 1, 2, 3 (`SettingsPage.tsx`, `TimelineCard.tsx`, `TimelineView.tsx`, `domain/timeline.py`, `handover_service.py`) -> apply after 1 and 2; task 1.1 checks their state and stops if not met.
- In-flight state lost on restart -> failure is also persisted; a run interrupted by a restart simply shows no run (nothing was saved).
- Estimating many sessions reads many files -> capped at 10, off the event loop.
- Old web bundle PUTs removed keys -> ignored.
- Cost safety rests on the server: `confirmed: true`, local-only, no MCP tool, no timer (guard test).

## Migration Plan

Ship as one release. No data migration; old settings keys are ignored; the two `/retry` routes disappear (documented as breaking). Rollback is a revert.
