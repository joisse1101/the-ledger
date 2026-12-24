# Tasks

## 1. Reaching the view

Satisfies: responsive-layout (Projects and Sessions are desktop only), follow-ups-view (Live links to Follow-ups on a phone).

- [x] 1.1 Let the Follow-ups view through `DesktopOnly.tsx` and add its new wording and link for Sessions. Verify with `DesktopOnly.test.tsx` and `App.test.tsx`: Follow-ups at 390 px, the other views with the notice and no request, Projects unchanged, and a window that is widened.
- [x] 1.2 Make sure `.scratch/follow-ups-design/` holds the design files of GitHub issue #173. Add the Follow-ups row of `LivePhone.dc.html` to the Live page on a narrow screen. Verify with `LiveList.test.tsx`: some waiting, none waiting, and no row on a wide screen.
- [x] 1.3 Docs task: modified `wiki/contributing/frontend/Shell-And-Theme.md` and modified `wiki/user-guide/navigating-the-ledger/Live-Sessions.md`. Verify with `python scripts/check_docs.py`.

## 2. Phone layout

Satisfies: follow-ups-view (Follow-ups works on a phone).

- [x] 2.1 Lay out the list, the empty state and the trail for a narrow screen from their `-mobile` design files. Verify with the component tests at the narrow width class: session names as text on the trail, and no view switch.
- [x] 2.2 Show the flag, Continue, picker and checklist dialogs as sheets, from their `-mobile` design files where there is one. Verify with their tests at the narrow width class: open, close, and focus back on the opening button.

## 3. Read only

Satisfies: follow-ups-view (Follow-ups is read only on another device, The trail and the note can be read on another device).

- [x] 3.1 Add `readOnly` to the view as design D1 and D4 say, from `followups-list-readonly-desktop.dc.html` and its phone version. Verify with `FollowUpsView.test.tsx` and `FollowUpTrail.test.tsx`: the line at the top, each action off with its reason, no suggestion, banner or checklist, the note readable, and a narrow window on the PC with its actions on.
- [x] 3.2 Verify in `api/tests/test_follow_up_routes.py` that every follow-up route that writes, found by listing the app's routes, answers 403 to another device and stores nothing.
- [x] 3.3 Docs task: modified `wiki/user-guide/navigating-the-ledger/Follow-Ups.md`, modified `wiki/user-guide/navigating-the-ledger/Remote-Access.md` and modified `wiki/contributing/frontend/Follow-Ups-Page.md`. Verify with `python scripts/check_docs.py`.

## 4. Integration checks

- [ ] 4.1 Hand the test task to the `test-runner` agent with the files this change touched, each suite in full: `cd api; pytest` (default temp folder), `cd api; pytest ../scripts/tests`, `cd web; npm test`, `cd web; npm run build`. Verify every command it reports has exit code 0.
- [ ] 4.2 Run the app on mock data under `.scratch/` and dispatch the `ui-reviewer` agent at 390 x 844 against the seven `-mobile` files design.md names and `LivePhone.dc.html`, and at 1440 px against `followups-list-readonly-desktop.dc.html` and frame 3 of `States.dc.html`. Act as another device with a mocked answer, not with the real gateway. Verify each reported difference is fixed or recorded in design.md, and that no page scrolls sideways at 320 px.
