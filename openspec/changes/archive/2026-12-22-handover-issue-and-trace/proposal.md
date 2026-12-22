## Why

Issue #165 (section 5, plus Copy resume prompt from section 2): a handover means the work is paused, but nothing tracks it, so the user has to remember to pick it up and cannot see where it went. Writing a handover should open an issue that follows the work across sessions until the user resolves it. This is change 5 of the five-change split and is applied after `remove-terminals-and-pairing`, `session-and-issue-statuses`, `claude-on-request` and `flag-a-message`; it fills the seams they leave.

## What Changes

- Writing a handover also creates an issue "Resume: <session title>" (repo of the session's project, status Handed over, evidence kind Handover) in the same request, with no Claude call. If the issue cannot be created the handover stands, the response carries the reason, and a retry route creates the issue only.
- A second handover joins the unresolved handover issue its session belongs to (as origin or as carrier); if that issue is resolved, or there is none, a new issue is created. Every handover gets its own memory file (`-2`, `-3`) instead of overwriting one.
- New table `issue_events` (handover written, resumed, linked, resolved, reopened) and two columns on `handovers` (`issue_id`, `message_count`). The trace, the Handover evidence items and the issue status come from the events.
- The Ledger notices a resume by itself: the same session id taking new messages, or a new session whose first prompt carries the handover file name or `Ledger issue #N`. Only the snapshot refresh writes this; reads never write, and the Ledger's own headless runs are ignored. The issue moves to Resumed, the session shows Working while it runs and goes back to Handed over; a new session carries the issue and the original stays Handed over.
- Only the user resolves a handover issue. Mark resolved and Reopen are recorded as events; a resolved issue stops holding its sessions in Handed over (rule already defined by `session-and-issue-statuses`, this change supplies the "issue resolved" input).
- Manual "Link a live session" (new dialog with the "Session not found" failure) and "Remove link" on a trace line.
- Copy resume prompt: a short prompt that points at the handover file and names the issue with `(Ledger issue #N)` (recorded deviation from the board wording, the second detection key). Offered only where a handover exists, same Copied pattern as Copy resume command (no toast).
- Issues view: Now in / Last carrier, the Trace, Handover evidence, the "For tools (proposed)" panel with Copy as text, Read handover in place of the board's self-link "Open handover issue" (recorded deviation).
- MCP tool `get_issue_trace(issue_id)`, read-only, returns where the issue went; the dialog of Write handover shows "It also creates an issue" and the issue-failed state.
- **BREAKING** none. Existing handovers keep working with no issue (nothing is backfilled).

## Capabilities

### New Capabilities
- `handover-issue`: the issue a handover creates, its events and trace, how a resume is detected, manual link and removal, resolve and reopen, and the resume prompt's role in finding a new session.

### Modified Capabilities
- `handover-writer`: handover files are unique per handover; a resume prompt for a handover.
- `session-log`: the issue events are stored durably; the new write routes need a local request.
- `mcp-server`: the `get_issue_trace` tool.
- `web-dashboard`: the Issues view shows the trace, evidence and For tools panel; Copy resume prompt, Link a live session, Reopen, the issue line on cards.

## Impact

Backend: `api/app/repositories/db/connection.py`, `repositories/session_log_store.py`, new `domain/issue_trace.py` and `services/issue_trace_service.py`, `services/handover_service.py`, `services/session_log_service.py`, `domain/live_snapshot.py` and `domain/timeline.py` (open-handover input), `routers/session_log.py`, `schemas/session_log.py`, `mcp/tools.py`. Frontend: `web/src/api/types.ts`, `queries.ts`, `lib/issues.ts`, `IssuesView.tsx`, `TimelineCard.tsx`, `SessionDialog.tsx`, `AllList.tsx`, the shared copy hook of change 1, a new link dialog. Boards: `HandoverIssue.dc.html`, `HandoverManual.dc.html`, `SessionsIssues.dc.html`, `SessionDetail.dc.html`.

Wiki pages:
- modified wiki/contributing/backend/History-Store.md
- modified wiki/contributing/backend/API-Routes.md
- modified wiki/contributing/backend/MCP-Server.md
- modified wiki/contributing/backend/Live-Sessions-And-Prompts.md
- modified wiki/contributing/backend/Security.md
- modified wiki/contributing/frontend/Sessions-Page.md
- modified wiki/user-guide/navigating-the-ledger/All-Sessions.md
