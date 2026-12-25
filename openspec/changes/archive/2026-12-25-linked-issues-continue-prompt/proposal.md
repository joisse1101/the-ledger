# Proposal: linked-issues-continue-prompt

Depends on: linked-issues-list

## Why

A session that continues the work needs to know every issue it belongs to (GitHub issue #183). Today only a Fix later's prompt names an issue, and by number only, which says nothing about another repo or GitLab. This is change 7 of 7.

## What Changes

- The Continue prompt of a Fix later, a Bookmark and a Handover lists every linked issue with its host, repo, number and link.
- The note file that Continue saves for a Fix later or a Bookmark lists them too.
- The list is never cut to make the prompt shorter. Issue titles are left out, because other people write them.
- A follow-up with no linked issue has the same prompt as today.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `follow-ups`: the Continue prompt and the note file name every linked issue.

## Impact

- Backend: `api/app/services/continue_service.py`, `api/app/services/handover_files.py`.
- Frontend: `ContinueDialog.tsx` shows the longer prompt; its layout is checked on desktop and phone.

Wiki pages:
- modified wiki/contributing/backend/API-Routes.md
- modified wiki/user-guide/navigating-the-ledger/Follow-Ups.md
