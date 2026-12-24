# Proposal: follow-ups-link-and-suggest

Depends on: follow-ups-session-surfaces

## Why

A handover that was continued without its prompt is never noticed, so it stays Waiting (GitHub issue #173). The Ledger can suggest the likely session, and the user can name any session by hand. This is change 5 of 8.

## What Changes

- The Ledger records which files each session edited, helper agents included, relative to the repo so that a worktree copy counts as the same file.
- A Waiting handover shows "Continued in X?" when a session in the same project started after it and edited one of the same files. The user answers `Yes, link it` or `No, keep waiting` and can read why it matched.
- Nothing is linked without the user. After a no, that session is not suggested again for that follow-up, unless the no is undone.
- Mark done on a follow-up that shows a suggestion also links the suggested session, and its tooltip says so, as the design draws it.
- `I continued this in…` opens a picker with every recent session, same project first, with a search. It replaces the dialog that listed only live sessions.

## Capabilities

### New Capabilities
- `session-edited-files`: which files a session edited, how they are read and how long they are kept.

### Modified Capabilities
- `follow-ups`: the suggestion rule and its answers.
- `follow-ups-view`: the suggestion on the row and trail, and the session picker.
- `web-dashboard`: the live-session link dialog goes.

## Impact

- Backend: `api/app/repositories/db/scanner.py`, `connection.py`, `history.py`; a new pure module `api/app/domain/continuation.py`; the follow-up service and routes.
- Frontend: `SessionPickerDialog.tsx` replaces `LinkSessionDialog.tsx`; the list and trail.
- The transcript scan reads one more fact per tool call. Sessions whose transcripts are already gone have no edited files and are never suggested.

Wiki pages:
- modified wiki/contributing/backend/Data-Layer.md
- modified wiki/contributing/backend/History-Store.md
- modified wiki/contributing/backend/API-Routes.md
- modified wiki/contributing/backend/Stats-And-Queries.md
- modified wiki/contributing/frontend/Follow-Ups-Page.md
- modified wiki/user-guide/navigating-the-ledger/Follow-Ups.md
