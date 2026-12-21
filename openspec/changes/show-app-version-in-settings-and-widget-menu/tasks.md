# Tasks

## 1. Settings page card

- [x] 1.1 Add a pure helper that turns `InstanceInfo` into the card's summary, Version ("v" added only to a version starting with a digit) and Commit (first 7 characters) wording for the three states; verify with unit tests for installed, checkout, unreadable, a `pr-…` version and a full commit
- [x] 1.2 Render the "About this copy" card as the first card in `SettingsPage.tsx` with its CSS (stacked labels at phone width), showing no values while the data is loading or failed; verify `SettingsPage.test.tsx` covers the three states, first position, no buttons or inputs, and no data, and `cd web; npm test` passes
- [x] 1.3 Update `wiki/contributing/frontend/Shell-And-Theme.md` and `wiki/user-guide/navigating-the-ledger/Settings.md`; verify `python scripts/check_docs.py` passes

## 2. Widget menu line

- [x] 2.1 Add `fetchInstance()` (with a cached last value) to the widget `Api`, a new menu channel in `shared/ipc.ts`, the `MenuBridge` type and `preload/menu.ts`, and `sendInstance` with a cached `lastInstance` replayed on `did-finish-load` in `menuWindow.ts`; push the cached value on open and again after the fetch, with the role from `config.role`; verify `api.test.ts`, `ipc.test.ts` and a menu-window test cover a failed fetch, a checkout with the backend down, and the replay on first load
- [x] 2.2 Add the `role="separator"` rule and the `role="none"` line after `#status` in `menu.html`, `menuApp.ts` and `menu.css`, with the short commit as hover text, ellipsis for long text, and `reportHeight()` after each text change; update `INITIAL_HEIGHT` and its comment; add the dot (filled green for an installed copy, an empty ring for a checkout, as the canvas draws them) with the version in the monospace font and the three tooltips; verify `menu.test.ts` covers installed, checkout, unknown, each tooltip, not focusable, no click action, and `setHeight` called after the line is set
- [x] 2.3 Update `wiki/contributing/services/Widget.md`; verify `python scripts/check_docs.py` passes

## 3. Integration check

- [x] 3.1 Run `cd web; npm test; npm run build`, `cd widget; npm test; npm run build`, and `python scripts/check_docs.py`; verify all exit 0
- [x] 3.2 By hand in a running app (jsdom has no layout): at phone width the Settings card stacks labels above values; the widget menu fits the line with AFK shown and hidden, in light and dark; text is readable and the state is in words; verify with screenshots or a written note of what was seen

## 4. Design validation

- [x] 4.1 Dispatch one subagent (general-purpose, on Sonnet, since it needs the Skill tool) that loads `jois-design-ui-principles` and `playwright-cli`. Brief it with the approved canvas boards named in issue 140 (Settings, Settings phone, Desktop widget, Widget usage), the specs' wording for each state and the design's visual details. It starts the app from this checkout, captures the Settings page at desktop and phone width in the installed, checkout and unreadable states (light and dark), and compares each with its artboard. It reads the widget menu from the widget's own renderer page, because Electron windows are not driven by playwright-cli, and reports anything it could not capture. Verify the report lists, per state and width, a match or a named difference (wording, order, spacing, contrast, label-above-value at phone width), and that it edited no files
- [x] 4.2 Fix every difference the report names as a real mismatch, or record why it is accepted; verify by re-running 4.1 for the affected states and the web and widget tests still pass (Done: the version colour, the inset rule and the About card typography and columns were fixed. Accepted as is: the line is a fixed 24px row, not the board's 28px minimum, so the menu never grows when the backend answers.)
