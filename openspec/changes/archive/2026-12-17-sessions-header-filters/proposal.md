## Why

Issue #147 turns Manage Sessions into three views of the same sessions: All sessions, a Timeline and Issues. They share one header, one set of filters and one status vocabulary. This change is the third of nine. It builds the shared frame and the All sessions list's part of it, so the Timeline, Issues and report changes only fill in a view and reuse the filter state.

## What Changes

- Add a shared header to Manage Sessions with a view switch: All sessions, Timeline, Issues (with the open-issue count). The chosen view is kept in the URL (`?view=`). Timeline and Issues show an empty placeholder panel until their changes fill them in.
- Add a collapsed Filters bar shared by every view: a Filters button with a count, a one-line summary, Clear, and Group by (Time or Project, Timeline view) always visible. The panel holds Range (past day, week, month, or chosen months; not on the All list, which has no time window), Project, Status (All, Ongoing, Completed, Handed over) and Flagged only. The All list keeps its Version, Branch and Worktree filters and its search box.
- Keep the filter state in one hook, `useSessionFilters`, backed by the URL, with names and values matching the query of `GET /api/timeline`, so every view and the report read the same state.
- Show a status badge on every All sessions row (the `StatusBadge` of change 1; nothing for an ended session, as in the design).
- Extend `GET /api/transcripts` with `range`, `months`, `status` and `flagged_only` (same meaning as on the Timeline), and give every row `status`, `status_label` and `quiet_minutes`.

## Capabilities

### New Capabilities
None.

### Modified Capabilities
- `web-dashboard`: the Manage Sessions header, view switch, Filters bar and status badges.
- `transcript-history`: the sessions list takes the Timeline's filters and returns each row's typed status.

## Impact

- API: `api/app/routers/transcripts.py`, `services/transcript_service.py`, `schemas/transcripts.py`, `domain/timeline.py` (`session_status` helper shared with the card).
- Web: `pages/SessionsPage.tsx`, `components/sessions/` (`AllList`, `SessionsHeader`, `SessionsFilterBar`, `SessionsViewPlaceholder`, `StatusBadge`), `hooks/useSessionFilters.ts`, `lib/sessionFilters.ts`, `api/queries.ts`, `api/types.ts`, `styles/sessions.css`.
- Docs: wiki Sessions-Page, API-Routes. Desktop only; the MCP list tool is unchanged.
