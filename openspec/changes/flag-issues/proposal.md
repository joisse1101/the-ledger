## Why

Issue #147 asks to flag a problem found in a session and decide later (or at once) what to do with it. This is the ninth of nine changes. It builds the Flag an issue dialog, replaces the Issues view placeholder from change 3, and uses the issue tables and routes from change 2.

## What Changes

- A Flag an issue dialog opens from the flag button on a Timeline card: a Tag (Issue found or Bookmark), a note, the point it links to, and one next step: Start a new session, Write an issue, or Just bookmark. The primary button follows the step.
- The Issues view lists flagged issues with status, repo, where each was found and the sessions that carry it, with a trace panel, a Mark resolved link and per-issue actions (Start a session, Write an issue).
- New local-only routes: `POST /api/issues/draft` (a deterministic prompt, issue title and body from the note and the session, no model call), `POST /api/issues/{id}/start-session` (starts a portal session in a chosen repo and worktree and sends the prompt as its first message), `POST /api/issues/{id}/write` (runs `gh issue create` in the chosen repo).
- `RepoCli.create_issue` wraps `gh issue create`.
- The header's Issues count counts every issue that is not resolved. The issue list rows gain the title and status of each linked session.
- Remote devices get no flag button and no actions; the routes answer 403.

## Capabilities

### New Capabilities
None.

### Modified Capabilities
- `web-dashboard`: the Flag an issue dialog and the Issues view.
- `remote-session-control`: starting sessions and writing issues stay on this PC.

## Impact

- API: `domain/issue_draft.py`, `services/issue_service.py`, `services/terminal_service.py`, `services/session_log_service.py`, `infra/repo_cli.py`, `repositories/session_log_store.py`, `repositories/db/connection.py`, `routers/session_log.py`, `schemas/session_log.py`.
- Web: `FlagIssueDialog`, `IssuesView` (replaces `SessionsViewPlaceholder`), `TimelineCard`, `TimelineView`, `SessionsHeader`, `api/queries.ts`, `api/types.ts`, `styles/sessions.css`.
- Docs: wiki API-Routes, Security, Sessions-Page.
