## Why

Issue #147 asks for a progress report: what finished across projects over a day, week, month or chosen months, as text a person or a Claude session can paste into a report. This is the eighth of nine changes. It fills the Group by Project notice that change 4 left on the Timeline, using the Timeline data (change 2) and the shared filters (change 3).

## What Changes

- One server-side renderer builds the report from the Timeline cards: completed tasks (sessions Ended or Handed over) per project with time, title, why and outcome, plus an optional quiet list of what is still going. It writes Markdown.
- New route `GET /api/progress-report` returns that Markdown with a structured list the page draws.
- The Timeline's Group by Project shows the Report view (Progress report header, Copy as text with a preview, a section per project, empty state). Copy as text copies the API's text; the web never writes its own Markdown.
- New MCP tool `get_progress_report` (`time_range` or `months`, `projects`, `include_ongoing`) returns the same text and the structured list.
- Outcome lookup: `RepoCli.pr_for_branch` runs `gh pr list --head <branch>` in the session's folder, cached and time-limited like the repo counts. A completed task shows its pull request (number, state). `GET /api/sessions/{id}/outcome` serves the same lookup and fills the Result row of an Ended Timeline card.

## Capabilities

### New Capabilities
None.

### Modified Capabilities
- `web-dashboard`: the Report view.
- `mcp-server`: the `get_progress_report` tool.

## Impact

- API: `domain/progress_report.py`, `services/progress_report_service.py`, `services/outcome_service.py`, `infra/repo_cli.py`, `routers/session_log.py`, `schemas`, `mcp/tools.py`.
- Web: `ReportView`, `TimelineCard` (Result row), `api/queries.ts`, `api/types.ts`, `SessionsPage`, `TimelineView`, `styles/sessions.css`.
- Docs: wiki API-Routes, MCP-Server, Sessions-Page.
