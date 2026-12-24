# Tasks

## 1. Shared parts

Satisfies: web-dashboard (Session actions sit in one menu, Menus and dialogs give focus back, Sessions say where their work went).

- [x] 1.1 Add `follow_up` to the session list, session card, Timeline and report payloads, as design D1 says, and remove `handover_issue` from them. Verify with `api/tests/services/test_follow_up_service.py` and the route tests: waiting, continued elsewhere, continued in the same session, undone, and a chain of three sessions. Keep a handover run's note and point in its state and return them, as design D5 says. Verify with `api/tests/test_handover_routes.py`.
- [x] 1.2 Build `ActionsMenu.tsx` and `web/src/lib/sessionActions.ts`. Verify with `ActionsMenu.test.tsx` (arrow keys, Enter, Escape, focus return, one menu at a time) and `sessionActions.test.ts` (the items and reasons for each status, folder gone, another device).
- [x] 1.3 Docs task: modified `wiki/contributing/frontend/Shared-Components.md` and modified `wiki/contributing/backend/API-Routes.md`. Verify with `python scripts/check_docs.py`.

## 2. List and session card

Satisfies: web-dashboard (The list explains its rows and costs, The session card groups its actions, Hand over is on every session, Copy resume command, the messages requirement, A filled flag opens its follow-up).

- [x] 2.1 Make sure `.scratch/follow-ups-design/` holds the design files of GitHub issue #173. Rework `AllList.tsx` from `Sessions.dc.html`. Verify with `AllList.test.tsx`: the menu per status, the follow-up lines, the flag count and the line under the list.
- [x] 2.2 Rework `SessionDialog.tsx` and `MessagesSection.tsx` from `SessionDetail.dc.html` and `FlowMessageFlag.dc.html`, with the panel on a filled flag. Verify with `SessionDialog.test.tsx` and `MessagesSection.test.tsx`: handed over, continued, continues, working, copied, and Mark done with Undo in the panel.

## 3. Timeline and report

Satisfies: web-dashboard (Cards offer Summarise on request, Rows and cards keep their flag count, The Timeline card words, The progress report uses the follow-up words).

- [ ] 3.1 Rework `TimelineCard.tsx` and `CheckpointHistory.tsx` from `TimelineCard.dc.html`, `SessionsTimeline.dc.html`, `TimelineStates.dc.html` and `CheckpointFlag.dc.html`, and remove `HandoverIssueLine.tsx`. Verify with `TimelineCard.test.tsx`, `TimelineView.test.tsx` and `CheckpointHistory.test.tsx`: each status, each reason, the folder gone, and a run that works, fails and is retried with its note and point (A failed handover can be tried again as it was).
- [ ] 3.2 Rework `ReportView.tsx` from `SessionsReport.dc.html`. Verify with `ReportView.test.tsx`: waiting, continued, nothing finished and the copied preview.
- [ ] 3.3 Match the wording of the note form and of the status texts to `AddNote.dc.html`, `SessionStatuses.dc.html`, `States.dc.html` and `Main.dc.html`, except the parts design.md leaves for later. Verify with the tests of `NoteForm`, `LiveList` and `sessionStatus`.
- [ ] 3.4 Docs task: modified `wiki/user-guide/navigating-the-ledger/All-Sessions.md`, modified `wiki/user-guide/navigating-the-ledger/Live-Sessions.md` and modified `wiki/contributing/frontend/Sessions-Page.md`. Verify with `python scripts/check_docs.py`.

## 4. Integration checks

- [ ] 4.1 Hand the test task to the `test-runner` agent with the files this change touched, each suite in full: `cd api; pytest` (default temp folder), `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`. Verify every command it reports has exit code 0.
- [ ] 4.2 Run the app on mock data under `.scratch/` and dispatch the `ui-reviewer` agent at 1440 px against `Sessions`, `SessionDetail`, `SessionsTimeline`, `SessionsReport`, `TimelineCard`, `TimelineStates` and `CheckpointFlag` (`.dc.html`). Verify each reported difference is fixed or recorded in design.md.
- [ ] 4.3 Dispatch the `ui-reviewer` agent at 1440 px against `AddNote`, `SessionStatuses`, `States`, `Main`, `FlowBrowse`, `FlowTimeline`, `FlowMessageFlag` and `FlowClaudeOnRequest` (`.dc.html`). Verify each reported difference is fixed or recorded in design.md.
