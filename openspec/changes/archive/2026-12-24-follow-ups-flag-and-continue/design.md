# Design

## Context

See proposal.md for why. After the two changes before this one, flags save follow-ups, the list and trail exist, and three separate pieces still do the flagging: `FlagIssueDialog.tsx`, the box in `CheckpointHistory.tsx` and the message flow. A Claude run is started and tracked by `claude_actions_service` and `claude_run_service`, with `ClaudeRunDialog.tsx` in the page. `handover_files.py` names handover files and builds their prompt.

Design files: `FlagIssue.dc.html`, `followups-continue-default-desktop.dc.html`, `CheckpointFlag.dc.html` (dialog and rows) and `AddNote.dc.html` (the Flag button of a note).

## Goals / Non-Goals

**Goals:** one dialog per job, and prompts the pickup rule can recognise.

**Non-Goals:** the `/handover` frames (19, 20, 30, 31 of `FlagIssue.dc.html`), left for `handover-command`; the "…" menus and the panel on a filled flag, left for `follow-ups-session-surfaces`. Until then the current buttons open the new dialogs.

## Decisions

### D1. The dialog gets a source, once
`FlagDialog` takes `source: {type: "session" | "message" | "checkpoint" | "note", sessionId, …}` when it opens and never reads the page's selection again. That is what keeps the session through every choice. The steps (choose, estimate, running, saved, failed) are one state value, so two steps can never show together.

### D2. Saving first, GitHub second
Save sends the flag; when a GitHub issue was asked for, the same request then calls GitHub and answers `{follow_up, github: {url} | {error}}`. Try again calls `POST /api/follow-ups/{id}/github-issue`. Alternative: two calls from the page. Rejected, because closing the page between them would lose the request.

### D3. Handing over from a point
`POST /api/sessions/{id}/handover/write` takes an optional `note` and `point` (a message index or a checkpoint id). The point is read by the server and added to the prompt after the instructions, and counted in the estimate. The flag row for the point is saved with the handover's follow-up in one transaction, only when the run worked.

### D4. The note file is written when Continue asks
`POST /api/follow-ups/{id}/prompt` writes the file and answers the prompt, the folder and which choices are off. It is a POST because it writes a file, so it needs a local request. Files are named `followup-<slug>-fu<n>.md`: the number keeps two equal titles apart and stays the same after an edit. They are not added to `MEMORY.md`, because that index is loaded into every session and these files matter to one.

The design shows the name without the number. The number is added on purpose and recorded as a deviation.

### D5. The prompt for a handover
The wording follows the design: "Continue the work in <file>. Read that note first. (Ledger follow-up FU-<n>)". The full path is given only when the folder is gone. It holds the user's home folder, as the design draws it, and goes only to this PC's clipboard.

### D6. Two texts of the design that change
The Ledger stores only the start of a first prompt, so a prompt quotes a shortened note and the file holds all of it; otherwise the number at the end could be cut off and the pickup missed.

After the resume command of a Fix later is copied, the design says "It becomes Picked up". More messages in the session it was flagged in do not count as a pickup (follow-ups), so the dialog says that it stays Waiting until the user presses Mark done.

### D7. Differences from the design that stay
The design review of task 5.2 found these, and they stay:

- Tooltips in a dialog stand above the button row, because below it the dialog's edge would cut them off.
- A session that waits for an answer reads "Needs decision", the app's word everywhere, not "Needs you".
- Fix later on a whole session also offers the GitHub issue, because the spec asks for it on every source but a note.
- The dialog also names the session in the GitHub step, so the user still sees what is flagged.

## Risks / Trade-offs

- [`FlagIssue.dc.html` shows Hand over as on for a Working session, through `/handover`] → off with "A turn is running. Wait until it ends." until the last change.
- [Files pile up in the memory folder] → one per follow-up, only when continued. The user guide says where they are.
