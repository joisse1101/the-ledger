# Proposal: follow-ups-flag-and-continue

Depends on: follow-ups-list-and-trail

## Why

Today a session, a message and a checkpoint are each flagged in a different way, and it is not clear how to start a handover or what to do after pressing a button (GitHub issue #173). This is change 3 of 8.

## What Changes

- One flag dialog serves sessions, messages, checkpoints and notes, with Fix later, Bookmark and Hand over. A note offers only the first two.
- Fix later can also create a GitHub issue. When GitHub refuses it, the follow-up is still saved and the dialog offers Try again. **BREAKING:** today nothing is saved in that case.
- Hand over goes through the token estimate, then a Claude run writes the note. Handing over from a message or a checkpoint notes that point as where the work stopped.
- A new Continue dialog offers a new session (a prompt to copy) or the same session (a command to copy), and says why a choice is off.
- Continuing a Fix later or a Bookmark writes a short `followup-….md` file to the project's memory folder, because its prompt points at that file.
- A note card gets a Flag button.
- The checkpoint flag box and its 140-character limit are replaced by the dialog.

The `/handover` choice in the design is left out until `handover-command`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `follow-ups-view`: the flag dialog and the Continue dialog.
- `follow-ups`: the Continue prompts and the follow-up note file.
- `session-flags`: flagging a session and a note; an optional GitHub issue after saving; no note limit.
- `web-dashboard`: the two old flag dialogs, the checkpoint flag box and Copy resume prompt go.

## Impact

- Frontend: new `FlagDialog.tsx` and `ContinueDialog.tsx`; `FlagIssueDialog.tsx` and `CopyResumePrompt.tsx` are removed; `CheckpointHistory.tsx`, `MessagesSection.tsx`, `NoteCard.tsx` and the cards that open the dialogs change.
- Backend: `api/app/services/` for flags, notes, handovers and `handover_files.py`; routes under `/api/follow-ups`.
- Files: the Ledger writes follow-up files to Claude Code's project memory folder, as it already does for handovers.

Wiki pages:
- modified wiki/user-guide/navigating-the-ledger/Follow-Ups.md
- modified wiki/user-guide/navigating-the-ledger/All-Sessions.md
- modified wiki/contributing/frontend/Follow-Ups-Page.md
- modified wiki/contributing/frontend/Sessions-Page.md
- modified wiki/contributing/frontend/Shared-Components.md
- modified wiki/contributing/frontend/Api-Layer.md
- modified wiki/contributing/backend/API-Routes.md
- modified wiki/contributing/backend/Live-Sessions-And-Prompts.md
