# Tasks

## 1. Backend: flagging

Satisfies: session-flags (every requirement in this change's delta), follow-ups (A handover can name where the work stopped).

- [ ] 1.1 Let a session and a note be flagged, drop the 140-character limit, and refuse a handover of a note, in the flag and note services and the `/api/follow-ups` routes. Verify with `api/tests/test_follow_up_routes.py` and `test_checkpoint_flag_routes.py`: two flags on one session, a long note, a note flagged twice, an unknown session, and 403 from another device.
- [ ] 1.2 Save the follow-up before calling GitHub, as design D2 says. Verify with `api/tests/test_issue_actions.py` and a fake GitHub CLI: created, refused, retried, and a second issue refused.
- [ ] 1.3 Take a note and a point in the handover estimate and run, as design D3 says. Verify with `api/tests/services/test_handover_service.py` and a fake `claude`: the prompt holds the point and the note, the estimate counts them, and a failed run leaves no flag.

## 2. Backend: Continue

Satisfies: follow-ups (a prompt to continue it, Continuing writes a note file).

- [ ] 2.1 Add the follow-up note file and the prompts to `api/app/services/handover_files.py`, and `POST /api/follow-ups/{id}/prompt`. Verify with a new `api/tests/services/test_follow_up_prompt.py` in a temp home: each kind, an edited note, a folder that is gone, a memory folder that cannot be written, `MEMORY.md` unchanged, and 403 from another device.
- [ ] 2.2 Check that a session started with each new prompt is picked up. Verify with one case per kind in `api/tests/services/test_follow_up_pickup.py`.
- [ ] 2.3 Docs task: modified `wiki/contributing/backend/API-Routes.md` and modified `wiki/contributing/backend/Live-Sessions-And-Prompts.md`. Verify with `python scripts/check_docs.py`.

## 3. Flag dialog

Satisfies: follow-ups-view (flag dialog requirements, Notes can be flagged from their card), web-dashboard (Checkpoint rows can be flagged and filtered).

- [ ] 3.1 Make sure `.scratch/follow-ups-design/` holds the design files of GitHub issue #173. Build `FlagDialog.tsx` from `FlagIssue.dc.html` without the `/handover` frames, reusing the estimate and run parts of `ClaudeRunDialog.tsx`. Verify with `FlagDialog.test.tsx`: each source and session status, the session kept through every choice, saved, not saved, GitHub created and refused, estimate, run failed, and focus back on the opening button after Escape.
- [ ] 3.2 Open it from the Timeline card, session card, messages, checkpoint rows and note cards, build the flagged row of `CheckpointFlag.dc.html`, and remove `FlagIssueDialog.tsx` and the box under a row. Verify with the tests of `CheckpointHistory`, `MessagesSection`, `NotesSection` and `TimelineCard`.

## 4. Continue dialog

Satisfies: follow-ups-view (The Continue dialog offers two ways to carry on, The same session is off when it cannot be reopened).

- [ ] 4.1 Build `ContinueDialog.tsx` from `followups-continue-default-desktop.dc.html` and open it from the list, the trail and wherever Copy resume prompt is today, then remove `CopyResumePrompt.tsx`. Verify with `ContinueDialog.test.tsx`: each kind for a new and the same session, still open, deleted, folder gone, and a refused clipboard.
- [ ] 4.2 Docs task: modified `wiki/user-guide/navigating-the-ledger/Follow-Ups.md`, modified `wiki/user-guide/navigating-the-ledger/All-Sessions.md`, modified `wiki/contributing/frontend/Follow-Ups-Page.md` and modified `wiki/contributing/frontend/Sessions-Page.md`. Verify with `python scripts/check_docs.py`.

## 5. Integration checks

- [ ] 5.1 Hand the test task to the `test-runner` agent with the files this change touched, each suite in full: `cd api; pytest` (default temp folder), `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`. Verify every command it reports has exit code 0.
- [ ] 5.2 Run the app on mock data under `.scratch/`, with a fake `claude` and a fake GitHub CLI, and dispatch the `ui-reviewer` agent against `FlagIssue.dc.html`, `followups-continue-default-desktop.dc.html`, `CheckpointFlag.dc.html` and `AddNote.dc.html` at 1440 px, naming the frames design.md leaves for later. Verify each reported difference is fixed or recorded in design.md.
