# Proposal: linked-issues-add-remove

Depends on: linked-issues-store

## Why

A flag can create one new GitHub issue but cannot point to an issue that already exists (GitHub issue #183). This is change 2 of 7: the rules and routes that link, remove and restore existing issues.

## What Changes

- The Ledger reads pasted text as issues: github.com issue links, GitLab issue links (self-hosted included, `/-/issues/<n>` and `/-/work_items/<n>`), and numbers (`123`, `#123`) of the follow-up's project repo.
- Pull request and merge request links, GitHub hosts other than github.com, duplicates, and a number for a project with no single known repo are refused, each with its reason.
- Issues can be added to and removed from any follow-up, handovers included. A removal can be undone and changes nothing on GitHub or GitLab.
- Flagging a session, message, checkpoint or note as Fix later or Bookmark can save linked issues with it.
- Adding, removing and restoring send nothing to GitHub or GitLab, and work only from the PC the Ledger runs on.

The page gets these actions in later changes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `follow-ups`: linking, removing and restoring issues, and what counts as an issue link.
- `session-flags`: a flag can be saved with linked issues.

## Impact

- Backend: `api/app/core/linked_issue.py`, `api/app/repositories/linked_issue_store.py`, a new `api/app/services/linked_issue_service.py`, `issue_service.py`, `follow_up_service.py`, the message, checkpoint and note flag services, the routers and `api/app/schemas/`.
- New routes: read pasted text, a project's issue repo, and add, remove and restore a linked issue.
- No new dependency.

Wiki pages:
- modified wiki/contributing/backend/API-Routes.md
- modified wiki/contributing/backend/Security.md
- modified wiki/contributing/backend/History-Store.md
- modified wiki/contributing/backend/Logging.md
