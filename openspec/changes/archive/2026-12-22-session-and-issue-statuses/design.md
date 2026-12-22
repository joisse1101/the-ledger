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

**D7. Status row component.** A `StatusFilterRow` in `components/sessions/` wraps `ButtonSelector` and takes counts from the API (`counts` already ignores the Status filter in the Timeline response; `GET /api/transcripts` and the report get the same field). `SessionsPage` renders it beside `SessionsFilterBar` for All, Timeline and Report; on Issues it renders `IssueStatusChips` instead. `summarizeFilters` counts a chosen Status and names it (see the second review below), and Clear resets it.

**D8. Issue status values.** `ISSUE_STATUSES = (open, handed-over, resumed, written, closed)`. `started` is migrated by one idempotent `UPDATE flagged_issues SET status = 'open' WHERE status = 'started'` run when the store opens; session links are untouched. No column or constraint changes, so the data model is unchanged; a foreground data-model-reviewer pass confirms that. `handed-over` and `resumed` are written only by the handover change. The Issues view stops filtering by the found-in session's status.

**D9. Waiting labels.** `waiting_label` becomes "Needs decision: <tool>", "Needs decision" without a tool, and "Asking a question"; the tool name comes from the pending prompt or the registry's waiting detail when present. The Live list shows it in the Decision pill, not as the Status word (see the deviation below).

## Review decisions (UI review against the boards, second pass)

Changed to follow the boards:

- **Status in the Filters badge and summary.** The earlier D7 left Status out of the count and the summary. Every TimelineStates frame draws it the other way (badge 2 for "Ended · Flagged only", summary "All statuses"), so the badge counts a chosen Status, the summary names it ("All statuses" when none) and Clear is offered when only Status is set. The Issues view has no Status row and leaves it out.
- **Six summary tiles.** Working, Working in background, Needs you, Your turn, Ended, Handed over, with sub lines "right now", "since HH:MM" and "in this range" (SessionsTimeline, TimelineStates 1a, 5, 6). The five-tile requirement was wrong and is fixed. Band lines read "working right now", "changed while you were away" and "seen before".
- **Rows, session card, report, Issues view.** In-row resume notes ("In your terminal", "No resume command while this session is working.", "Folder no longer exists", "Resume command copied. ..."), Read handover on rows and cards, the card header badge and "N flagged", the report's subtitle, Handed over badge, "Open resume issue" chip, "Copied" button, and the Issues view's "N not resolved" tab, lead paragraph, per-chip empty texts, "Copy a prompt for this issue", "View issue #N" and first issue selected.

Deviations that stay:

- **Timeline run lines.** SessionsTimeline draws "Summarising with Claude Haiku." and "Summary added to the checkpoints."; TimelineStates 10 draws "Summarising with Claude Haiku. You can leave this page." and "Summary added to the card: checkpoint 08:30, written by Claude Haiku. About 6,800 tokens sent.". FlowClaudeOnRequest step 2 draws "Summarised / Now: ... Checkpoint 08:30, written by Claude Haiku." TimelineStates is the board of these states, so the build follows it.
- **Nothing new.** HandoverManual draws "Nothing new since the last summary at 03:05. No call is made."; TimelineStates 10 draws "Nothing new was said since the last summary at 08:07, so there is nothing to summarise." The page-level board wins and both the server's reason and the card's note use it.
- **Handed over card meta line.** TimelineCard frame B draws "Started 01:10 · ended 03:05 · ran 1 h 55 min"; SessionsTimeline draws "Started 01:10 · ran 1 h 55 min". The build follows SessionsTimeline. The Ended stamp under Result is not drawn; the stamp is the checkpoint time.
- **Handed over issue line.** SessionsTimeline draws the issue and its status on one line ("Handover issue: <title> · <status>"); TimelineCard frame B puts the issue, the file and "Resumed in ..." on the handover line. The build keeps the two lines of SessionsTimeline and adds "Resumed in <session>." to the status when the issue was taken up.
- **Handed over failure wording.** HandoverManual step 5 draws "... Try again."; FlowClaudeOnRequest step 3 draws "... Nothing was saved." with Retry. The build follows FlowClaudeOnRequest.
- **Progress report MCP default.** FlowTimeline calls `get_progress_report` with `include_ongoing: true`, but SessionsReport, the page board, does not set a default and its Copy as text copies finished lines only. The tool keeps `include_ongoing` false by default; the dashboard asks for it explicitly.
- **Resume issue line in the copied text.** SessionsReport draws "Resume issue #N: Resumed in ..." in the Markdown as "proposed"; it is not built.
- **Show earlier sessions.** TimelineStates 1a draws a "Show 3 earlier sessions" button under an empty Since you left band; it is not built.
- **Tab order.** TimelineCard frame F draws a tab order that leaves out Summarise and Write handover; the build keeps them in the action row, after Copy resume prompt.
- **Live status cell and waiting text.** Main draws "Needs you" in the Status cell and "Needs decision: Bash" or "Asking a question" in the Decision pill. The Live list and the Live panel follow it (`liveStatusLabel`, `waitingText` in `lib/sessionStatus.ts`). The API's `status_label` still carries the waiting text (D9), so the Timeline card and the report show it as the label; those boards do not draw the waiting text.
- **Answered elsewhere (409) wording.** QuestionPhone draws "This question was already answered or has timed out (409). Nothing was sent. The page shows what Claude is doing now." with a Refresh button; FlowDecision step 4 and States 5 draw a shorter line. The page-level board wins for a 409 (alert with Refresh). A prompt that disappears with no 409 keeps the short "This session already moved on." in the same alert.
- **Remote off on another device.** QuestionPhone draws the status line "Remote mode is off. Answering from this device is unavailable. Turn it on from the PC the Ledger runs on." with a disabled Send answer. The line is built; the disabled button is not, because the server sends no prompt to a device while Remote mode is off, so there is no form to disable.
- **Send answer hint.** Main and LiveTablet add "The phone version of this form is QuestionPhone." to the hint; that sentence is a design note and is not built. The hint reads "Answer every question to send." (FlowDecision, QuestionPhone).
- **Auto-approve on a card.** LivePhone draws "Auto-approve on" as muted text; the build keeps the existing pill component and changes its text to "Auto-approve on".
- **Settings rejected-value wording.** FlowSettings draws "Remote hours must be between 1 and 24. Nothing was saved." The field shows the server's reason ("Must be a whole number from 1 to 24.") with a red border, `aria-invalid` and `aria-describedby`; the board text is a sample of the server's reason.
- **Saved line stays until the next edit.** A "Saved" line under one Settings field stays visible when another field is saved, because each field keeps its own save state.
- **All sessions status word.** The All sessions list still shows the API's waiting text as the status label for a waiting session; only the Live list and panel were changed to "Needs you".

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
