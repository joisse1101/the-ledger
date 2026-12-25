# Proposal: linked-issues-status-check

Depends on: linked-issues-add-remove

## Why

The user has to open every linked issue to see whether the work is finished (GitHub issue #183). This is change 3 of 7: the backend checks the issues of one follow-up when asked, and only then, because constant checks cause load and fail without a network.

## What Changes

- One request checks every linked issue of one follow-up through the GitHub command-line tool (`gh`) or the GitLab one (`glab`), and saves each status, title and time.
- One issue can fail, with a reason, without stopping the others. With no network nothing is saved and the last known statuses stay.
- "Closed as not planned" on GitHub is kept apart from "Closed", and both count as closed.
- A server is contacted only when its command-line tool is signed in to it, and no credential goes to any other server.
- No page load, timer, list or other request starts a check.

The page gets Check status in later changes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `follow-ups`: checking linked issues, what a check saves, and how it fails.

## Impact

- Backend: a new `api/app/infra/issue_cli.py`, `api/app/repositories/linked_issue_store.py`, `api/app/services/linked_issue_service.py`, `api/app/routers/follow_ups.py`.
- New route: `POST /api/follow-ups/{id}/check-issues`.
- Optional tool on the PC: `glab`, signed in for each GitLab server. Without it GitLab issues say why they could not be checked.

Wiki pages:
- modified wiki/contributing/backend/API-Routes.md
- modified wiki/contributing/backend/Security.md
- modified wiki/contributing/backend/Logging.md
- modified wiki/contributing/backend/History-Store.md
- modified wiki/contributing/Setup-And-Run.md
