## Context

Claude Code writes `~/.claude/sessions/<pid>.json` with `status` and, while waiting, `waitingFor`. Test sessions on 15 Dec confirmed: `busy` while a turn or a background subagent runs, `shell` for a background shell or Monitor, `waiting` with `waitingFor` "permission prompt" or "input needed", `idle`, file removed on exit. A healthy transcript can stay unchanged for minutes during a long task. The Ledger already knows a pending relay prompt (`pending_decision`) from `prompt_service.live_with_prompts`.

## Goals / Non-Goals

**Goals:** one typed status computed server-side; Quiet modifier; every current client reads the shared set; nothing drawn red.

**Non-Goals:** the timeline, checkpoints, handovers (the `handed-over` value is only reserved), Terminals redesign (#144).

## Decisions

**Pure mapper in a new domain module `api/app/domain/session_status.py`.** `SessionStatus` is a `str` enum. `status_from_registry(status, waiting_for, pending)` returns status, label and raw. Precedence: pending prompt or registry `waiting` gives `needs-you`; then `busy` gives `working`; `shell` gives `working-in-background`; `idle` gives `your-turn`; a missing or unreadable file gives `ended`; anything else gives `unknown`. A pure function is easy to test over the whole table.

**Handed over** is in the enum and the mapper accepts a `handed_over` flag that turns `your-turn` into `handed-over`; nothing sets it yet.

**Quiet is computed in `LiveSnapshot`, not the mapper.** It needs the newest modification time across the session transcript and `<transcript dir>/<session_id>/subagents/*.jsonl` files (and `agent-*.jsonl` beside it if present). The snapshot gets an injected `quiet_since(session_id, cwd) -> datetime | None` and a `quiet_threshold` provider so tests need no files. Quiet applies only to `working` and `working-in-background` and only when the age is at least the threshold; `quiet_minutes` is the whole minutes of age, else null. A missing transcript gives no Quiet, because nothing proves silence. The threshold is read from settings on each refresh (cheap, cached store).

**`waitingFor` parsed in `claude_sessions.py`** as `waiting_for: str` on `ClaudeSession`; `status` stays the raw word there (a repository reports what the file says), and the domain maps it.

**Payload.** `/api/live` items keep their keys and gain `status` (enum value, replacing the raw word), `status_raw`, `status_label` (human text, such as "Working", "Needs permission", or the raw text for unknown), `waiting_for`, `quiet_minutes`. The pending relay prompt is merged in `prompt_service.live_with_prompts`, where `pending_decision` is known, so that service recomputes status to `needs-you`.

**Quiet setting.** Stored as `quiet_minutes` beside the widget settings in `settings_store`, whole number 1 to 240, default 30, validated like the AFK number. Request body `session_status: {quiet_minutes}`; response `session_status: {quiet_minutes}`. The Settings page gets a "Session status" section with one number field, matching the AFK control.

**Clients.** A shared TypeScript union `SessionStatus` in `web/src/api/types.ts` and `widget/src/shared/types.ts` (the widget imports nothing from web, so it duplicates the union). `terminalRows.ts` maps `needs-you`, `working` and `working-in-background` to its row statuses (`needs-you`, `working`, `idle`/`ended`); its `SessionStatus` type is renamed `RowStatus` is not needed: it takes the shared set directly, with `exited` rows as `ended`. Widget tints: `needs-you` warm (existing pending), `your-turn` and `handed-over` green, working statuses none, Quiet amber, unknown none; a small icon per status, label on hover. No red remains in the status styling.

## Risks / Trade-offs

Colour and wording in `SessionStatuses.html` say Quiet is red and 15 minutes. Issue #147 and review decisions override: amber, 30 minutes default. Recorded as a deviation. A read racing a file's removal is already treated as not listed (the parse returns nothing), which is how Ended shows in Live today; the Timeline change will render Ended from stored rows.

An older cached browser tab reading the raw word will see the new values until it reloads; acceptable for a local app.

## Open Questions

None blocking. Plan-approval dialogs and silent gaps over 5 minutes were not tested; they fall to `unknown` or `working` and Quiet respectively.
