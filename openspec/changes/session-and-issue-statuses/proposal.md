# Proposal

## Why

Issue 165, section 6: the Ledger passes along Claude Code's loose status words, shows an "Unknown" status, calls finished sessions "Completed" in some places and "Ended" in others, and hides the Status filter inside the collapsed Filters panel. The new boards define one set of six statuses plus a Quiet modifier, a Status row that is always visible, and five issue statuses. The two later changes (Claude on request, handover issue) also need one shared rule for when a session may be sent to Claude, and one rule for when it counts as Handed over.

## What Changes

- Remove the Unknown status: a status that cannot be read shows no badge anywhere and matches only All.
- Ongoing becomes exactly Working, Working in background, Needs you and Your turn; the filter value `completed` becomes `ended` (`completed` stays accepted as an alias in URLs, the API and MCP).
- Add one Status row (All, Ongoing, Handed over, Ended, with counts) beside the Filters bar on All sessions, Timeline and Progress report, out of the collapsed panel. Live and the widget get none.
- Issues: statuses become Open, Handed over, Resumed (handover issues only), Filed as issue and Resolved. "In a session" is removed; stored `started` rows read as Open. The Issues view gets a row of issue-status chips with counts, replacing the Open/All switch and the filter by the found-in session's status.
- Waiting labels follow the boards: "Needs decision: <tool>" and "Asking a question".
- Handed over: one rule used everywhere. A session with an open handover is Handed over whenever it is not Working, Working in background or Needs you, including after its process ends, and returns to Handed over when a resumed turn ends. A handover stops being open when a newer one is written or its issue is resolved.
- Add the availability rule (backend refusal with reason plus a mirrored web helper) that blocks Claude calls on Working, Working in background, Needs you and unreadable status.
- **BREAKING** (API/MCP values): status `unknown` disappears and `completed` is reworded; the issue status `started` is gone.
- Drop the "Terminals list" wording from the session-status spec.

Deviation from the board, recorded on purpose: the SessionStatuses board says a Handed over session is "not in Live". Live and the widget keep listing running processes (an idle running session with an open handover shows Handed over there); ended or process-less Handed over sessions appear only on Sessions and Timeline.

Not in scope: the Claude-call actions themselves, writing a handover, the handover issue and `get_issue_trace` (sibling changes); they consume the helper and vocabulary defined here.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `session-status`: no Unknown status, Ongoing group, availability rule, Handed over rule, waiting labels, Terminals wording dropped.
- `web-dashboard`: Status row, issue status chips, Filters bar, All sessions list, Timeline bands and strip, Issues view.
- `session-log`: issue status set and migration, Timeline filter values.
- `desktop-widget`: row tints without Unknown.
- `mcp-server`: status values in `list_live_sessions` and status filters.

## Impact

- API: `domain/session_status.py`, `domain/timeline.py`, `domain/live_snapshot.py`, `services/transcript_service.py`, `services/progress_report_service.py`, `routers/session_log.py`, `repositories/session_log_store.py` (data-only update of `started`), `services/issue_service.py`, schemas, `mcp/tools.py`, and their tests.
- Web: `api/types.ts`, `lib/sessionFilters.ts`, `lib/issues.ts`, `SessionsFilterBar.tsx`, a new Status row component, `SessionsPage`, `IssuesView.tsx`, `StatusBadge.tsx`, `AllList.tsx`, `LiveList.tsx`, `TimelineCard.tsx`, `TimelineSummary.tsx`, `ReportView.tsx`, with tests.
- Widget: `shared/types.ts`, `renderer/view.ts`.
- Data: one idempotent UPDATE of `flagged_issues.status` (`started` to `open`); no schema change.
- Order: lands after remove-terminals-and-pairing, before claude-on-request and handover-issue-and-trace. The delta specs touch `web-dashboard` and `session-log` next to flag-a-message; requirement names differ, and only the Timeline read API and the Flagged issues text may need a small merge at archive.

Wiki pages:
- modified wiki/contributing/backend/Live-Sessions-And-Prompts.md
- modified wiki/contributing/backend/API-Routes.md
- modified wiki/contributing/backend/MCP-Server.md
- modified wiki/contributing/frontend/Sessions-Page.md
- modified wiki/contributing/services/Widget.md
- modified wiki/user-guide/navigating-the-ledger/Live-Sessions.md
- modified wiki/user-guide/navigating-the-ledger/All-Sessions.md
