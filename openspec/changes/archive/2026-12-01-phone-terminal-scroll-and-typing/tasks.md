# Tasks

## 1. Swipe to scroll

- [x] 1.1 Add `web/src/lib/touchScroll.ts`, a pure function that turns finger travel in pixels and the row height into whole wheel steps (one per three rows, up or down) plus the leftover travel, and treats travel under the tap threshold as no scroll. Verify with `web/src/lib/touchScroll.test.ts`: no step under the threshold, one step per three rows each way, leftover carried to the next move.
- [x] 1.2 Add `web/src/hooks/useTouchScroll.ts`. It listens for `touchstart`, `touchmove` and `touchend` on the terminal container and, only while `term.modes.mouseTrackingMode !== "none"`, dispatches one `WheelEvent` per step on the xterm.js element at the touch point and cancels the browser's default scroll. Call it from `TerminalViewPage.tsx` and remove its listeners on cleanup. Verify with hook tests: a downward swipe dispatches wheel-up events, a tap dispatches none, nothing is dispatched while mouse reporting is off, and unmount removes the listeners.
- [x] 1.3 Check against the running app in a phone-sized, touch-enabled browser (playwright-cli, a new session printing 200 lines with `! seq 1 200`) that a swipe down shows earlier lines and a swipe up returns. If xterm.js ignores the synthetic events, switch the hook to the `term.input` SGR fallback in design.md and re-run this check. Also check that a swipe scrolls xterm.js's own history in the normal screen (for example at a plain shell prompt), and widen the hook's mode check if it does not.
- [x] 1.4 Update the Terminal view section of `wiki/contributing/frontend/Terminals-Page.md` with swipe scrolling, add the new tests to its Tests section, and verify with `python scripts/check_docs.py`.

## 2. PgUp and PgDn keys

- [x] 2.1 Add PgUp (`\x1b[5~`, "Page Up") and PgDn (`\x1b[6~`, "Page Down") to `EXTRA_KEYS` in `TerminalViewPage.tsx`, and send every extra key through the same path as typed keys, so the resize frame goes first. Verify by extending the extra-keys test in `TerminalViewPage.test.tsx` to cover both new keys and the resize frame before each key.
- [x] 2.2 Add PgUp and PgDn to the extra-keys paragraph of `wiki/contributing/frontend/Terminals-Page.md` and verify with `python scripts/check_docs.py`.

## 3. Text box for typing on a phone

- [x] 3.1 Add the narrow-screen form to `TerminalViewPage.tsx`: a single-line input with `enterKeyHint="send"` and an accessible label, plus Send and Insert buttons. Send (and Enter in the input) delivers the text and then `\r` as a separate input frame, and an empty box sends `\r` alone. Insert delivers the text without `\r` and does nothing when empty. Both empty the box, keep focus in it and go through the resize-first path. All controls are disabled unless the connection is open. Style it in `TerminalView.module.css` with the existing tokens. Verify with tests in `TerminalViewPage.test.tsx` for each scenario of the text-box requirement, including "no text box on a wide screen".
- [x] 3.2 Check against the running app on a phone-sized browser that Send submits a prompt to Claude Code, rather than adding a line break, and that Insert leaves the text in Claude Code's input. If the Enter is swallowed, add the short delay before `\r` from design.md and re-run this check.
- [x] 3.3 Describe the text box in the Terminal view section of `wiki/contributing/frontend/Terminals-Page.md`, add its tests to the Tests section, and verify with `python scripts/check_docs.py`.

## 4. Integration checks

- [x] 4.1 Run `cd web; npm test` and `cd web; npm run build`. Verify that both exit with code 0.

## Workflow follow-up

- Open a follow-up for duplicate answers to Claude Code's terminal queries when two viewers share a session.
- Archive the change after review, updating `wiki/contributing/frontend/Terminals-Page.md` if anything changed during review.
