# Design

## Context

See proposal.md for motivation. The status set is computed in one place, `api/app/domain/session_status.py`, from Claude Code's registry word, a pending Ledger prompt and the latest handover. `domain/timeline.py` re-derives it for sessions that are not running (`ended`, or `handed-over` when a handover is current), and `transcript_service.py` uses the same helpers for the All sessions list. The web reads the typed value everywhere (`StatusBadge`, `LiveList`, `AllList`, `TimelineCard`, widget `view.ts`). Issue statuses are a plain TEXT column in `history.db` with no CHECK constraint; only "Start a session" ever wrote `started`, and change 1 removes that action. The shared filter lives in `web/src/lib/sessionFilters.ts` and the collapsed panel of `SessionsFilterBar.tsx`.

This change is designed against the state after remove-terminals-and-pairing (no focus action, no portal sessions) and ahead of flag-a-message, claude-on-request and handover-issue-and-trace.

## Goals / Non-Goals

**Goals:**
- One status set and one status derivation, with no Unknown.
- One Status row and one Ongoing definition on every page that lists sessions.
- Issue statuses and chips as the boards draw them.
- A single availability helper (backend, mirrored on the web) and a single Handed over helper that the next changes reuse.

**Non-Goals:**
- Writing handovers, creating handover issues, the Claude-call actions, `get_issue_trace`. They consume this change.
- Changing the registry words, the Quiet threshold or the widget dot colour.

## Decisions

**D1. No status is `None`, not a new value.** The registry mapper returns no status for an unlisted word; the API schemas make `status` optional and keep `status_raw`. Alternative: keep `unknown` but hide its badge. Rejected: the issue says no Unknown status, and a hidden value would still leak into types, filters and counts.

**D2. One derivation function decides Handed over.** `session_status` gets a pure function, for example `resolve_status(running_status, running, handover_open)`, used by `/api/live`, the Timeline, the transcripts list and the report. `handover_open` is a boolean the caller reads; this change defines it as "a handover exists for the session" (the latest handover is open unless superseded). Replacing `handover_is_current` (time comparison) removes the case where a resumed session shows Your turn instead of Handed over, which the board forbids. Change 5 adds the second input, "the handover issue is resolved", without changing the function. Alternative: keep the timestamp rule. Rejected: it contradicts the board (the session returns to Handed over after a resumed turn).
Precedence: Needs you, Working, Working in background, then Handed over (if open) over Your turn and Ended.

**D3. Live keeps listing running processes.** The board says a Handed over session is not in Live, but a running idle session with an open handover is still a process the user can type into, and hiding it from the Live list and the widget would hide a running session. So `/api/live` lists running processes with D2's status; Sessions and Timeline also list process-less sessions. Recorded as a deviation.

**D4. Ongoing is an explicit set.** `ONGOING = {working, working-in-background, needs-you, your-turn}` in the domain module; `matches_status` tests membership, so a session with no status matches only `all`. The strip counts one entry per real status, no `unknown` key.

**D5. Filter value `ended` with a `completed` alias.** The API, the web URL parser and the MCP tools accept `completed` and normalise it to `ended` at the boundary; the UI and docs only say `ended`. Alternative: keep `completed` as the wire value and relabel. Rejected: two names for one thing would stay in the code.

**D6. Availability helper.** Backend: `claude_call_block_reason(status) -> str | None` next to the status rules, returning the three reason strings of the spec; services for the later Claude-call routes raise a conflict error with that text. Web: the same function in `lib/sessionStatus.ts` returning the reason for disabled controls. Both are tested with the same table of cases so they cannot drift. The helper is defined and tested here; change 3 wires it to the routes.

**D7. Status row component.** A `StatusFilterRow` in `components/sessions/` wraps `ButtonSelector` and takes counts from the API (`counts` already ignores the Status filter in the Timeline response; `GET /api/transcripts` and the report get the same field). `SessionsPage` renders it beside `SessionsFilterBar` for All, Timeline and Report; on Issues it renders `IssueStatusChips` instead. `status` stays out of `summarizeFilters` count and summary, and Clear still resets it.

**D8. Issue status values.** `ISSUE_STATUSES = (open, handed-over, resumed, written, closed)`. `started` is migrated by one idempotent `UPDATE flagged_issues SET status = 'open' WHERE status = 'started'` run when the store opens; session links are untouched. No column or constraint changes, so the data model is unchanged; a foreground data-model-reviewer pass confirms that. `handed-over` and `resumed` are written only by the handover change. The Issues view stops filtering by the found-in session's status.

**D9. Waiting labels.** `waiting_label` becomes "Needs decision: <tool>", "Needs decision" without a tool, and "Asking a question"; the tool name comes from the pending prompt or the registry's waiting detail when present.

## Risks / Trade-offs

- Handed over now outlives the process, so a long-ago handover keeps its session in the Handed over group until a newer handover or a resolved issue. Acceptable per the board; before change 5 lands nothing resolves a handover, so the Timeline may over-count Handed over. Mitigation: ship before changes 3 and 5 only on the branch, and note it in the PR.
- `handover_is_current` is removed: tests and the live snapshot change together.
- Archive merges: flag-a-message also edits `web-dashboard` and `session-log`. Requirement names here differ, except none are shared; the Timeline read API text (flag-a-message) mentions "typed session status" and stays valid.
- Removing the Status field from the panel changes saved URLs' behaviour? It does not: `?status=` stays; only `completed` is aliased.
- The boards were not rendered; row widths and arrows are unchecked.

## Migration Plan

Deploy with the backend: the first start after upgrade runs the `started` to `open` update. Rolling back leaves `open` rows, which old code reads as Open, so no rollback step is needed.

## Review decisions (data-model-reviewer, task 2.2)

- Finding: `flagged_issues.status` has no CHECK. Decision: deferred. Adding one needs a table rebuild in SQLite and a second copy of the status list; the service layer already refuses values outside `ISSUE_STATUSES`. Follow-up for the PR description.
- The `started` to `open` update is idempotent and committed with the connection; `updated_at` is deliberately not bumped (a rename, not user activity).
- Findings 3 to 8 (foreign keys, `id` keys on link tables, `updated_at`, `through_line`) are older breaches in `ensure_log_schema` and out of scope here.
- Left alone: `add_portal_start`, `portal_starts` and `issue_portal_starts`, which are dead after change 1 but still part of `purge_session`; removing them is for a cleanup change.
