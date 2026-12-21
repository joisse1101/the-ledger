## 1. Route structure and access screens

- [x] 1.1 In `web/src/App.tsx`, nest `devices` and `:id` under the `terminals` layout route and add an index child; keep the URLs.
- [x] 1.2 In `web/src/components/AppShell.tsx`, keep hiding the phone tab bar for an open session now that the match is a child route; update `AppShell.test.tsx`.
- [x] 1.3 In `TerminalsLayout.tsx`, replace the redirect for `unavailable` with the "Remote access is off" screen: the design's text, a "Back to Live" button and a quiet "Turn on in Settings" link.
- [x] 1.4 Replace the inline unpaired sentences in `TerminalsPage.tsx` and `TerminalViewPage.tsx` with one shared "This device isn't paired yet" screen with a "Pair this device" button, rendered by the layout.
- [x] 1.5 Tests: unpaired and Remote-off screens render, no redirect, the Settings link points to `/settings`, and the PC browser is unaffected.

## 2. Shared pieces and rail

- [x] 2.1 Build from the design files in `.scratch/terminals-session-design/` (`Terminals.dc.html`, `SessionTablet.dc.html`, `TerminalStates.dc.html` frames 1, 6, 9): reuse markup where it fits, else translate it into the codebase's components and `tokens.css` variables.
- [x] 2.2 Move the new-session dialog state out of `TerminalsPage.tsx` into a shared hook or component so the rail, the empty state and the phone toolbar open one dialog.
- [x] 2.3 Add `SessionsRail` in `web/src/components/terminals/` using `useTerminals`, `useLive` and `buildSessionRows`: "Terminals" heading, quiet "New session" button, rows, "Paired devices" link; mark the open row with `aria-current`.
- [x] 2.4 Add the empty state ("No terminals yet", sentence, primary "New session", "Resume a past session in Manage Sessions" link) and the rail's "No sessions yet."
- [x] 2.5 Add the "Pick a session" screen with the "One of your sessions is waiting for you. Open <name>" line.
- [x] 2.6 Tests for the rail, the empty state and the pick-a-session screen.

## 3. Shell by width

- [x] 3.1 Rewrite `TerminalsLayout.tsx` as the shell: wide renders rail plus outlet; medium renders the strip plus outlet; narrow keeps the heading, tabs and outlet.
- [x] 3.2 Add `SessionStripRail` (a slim column of status dots and a menu button) and `SessionsDrawer` (the rail in a modal dialog, closed by a row, the scrim or Esc), following the pattern of `SessionSheet.tsx`.
- [x] 3.3 Make the index child show the empty state, "Pick a session" or, on narrow, the existing phone list; make `devices` render in the right column.
- [x] 3.4 Change `TerminalView.module.css` and `Terminals.module.css` so the session fills its column instead of the window.
- [x] 3.5 Tests: at wide, medium and narrow widths (mock `useViewportClass`), the right layout shows; opening a row changes the address and keeps the rail; the drawer opens and closes.

## 4. Review and docs

- [x] 4.1 Run the `ui-reviewer` agent against the files in `.scratch/terminals-session-design/` at 1440, 768 and 390 px.
- [x] 4.2 Update `wiki/contributing/frontend/Terminals-Page.md` (routes, shell, drawer, device screens) and `wiki/contributing/frontend/Shell-And-Theme.md` if its shell notes change; run `python scripts/check_docs.py` from the repo root.

## 5. Checks

- [x] 5.1 Run `cd web; npm test` (whole suite, on its own).
- [x] 5.2 Run `cd web; npm run build` and resize a real browser across the three widths.
