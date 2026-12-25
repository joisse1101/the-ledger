# Proposal: linked-issues-flag-dialog

Depends on: linked-issues-status-check

## Why

The moment of flagging is when the user knows which issues the work belongs to (GitHub issue #183). This is change 4 of 7: the flag dialog takes existing issues.

## What Changes

- For Fix later and Bookmark, the flag dialog shows "Link existing issues (optional)", for a session, message, checkpoint or note. Hand over does not show it.
- The field takes one or more links or numbers. What is wrong stays in the field with the reason. Text left in the field is added when Save is pressed, or stops the save when it is invalid.
- The saved step says how many issues are linked.
- "Also create a GitHub issue" stays for Fix later and can be combined with links. The user must choose the repo when the project has none, instead of getting the first repo of the list.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `follow-ups-view`: the flag dialog links existing issues, asks for a repo when there is no own one, and names what was linked.

## Impact

- Frontend: `FlagDialog.tsx`, `FlagIssueFields.tsx`, `FlagResult.tsx`, `FlagForm.tsx`, a new `LinkIssuesField.tsx` in `web/src/components/sessions/`, `web/src/lib/flagDialog.ts`, a new `web/src/lib/linkedIssues.ts`, `web/src/api/queries.ts` and `types.ts`.
- No backend change.

Wiki pages:
- modified wiki/contributing/frontend/Follow-Ups-Page.md
- modified wiki/contributing/frontend/Api-Layer.md
- modified wiki/user-guide/navigating-the-ledger/Follow-Ups.md
