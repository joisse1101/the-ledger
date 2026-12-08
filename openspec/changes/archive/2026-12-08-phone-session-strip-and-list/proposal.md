# Proposal

## Why

The Agent SDK conversation view shipped without three parts of the phone design: the way to hop between sessions, the quick-reply chips, and the redesigned Terminals list. On a phone the user must go back to the list to change session, and the list cards still show plain text rows, so they cannot see at a glance which session needs them.

## What Changes

- The phone session header gets a second line (`branch · mode`) and a switch button with a count badge of sessions waiting for the user.
- A one-line "Your terminals" strip under the header shows a chip per other session (status dot and name, current one marked), with a "…" chip that opens the list when not all chips fit. It never scrolls sideways.
- The switch button opens a bottom sheet titled "Your terminals" with one row per session (dot, name, last activity, status) and an "All terminals and new session" button.
- A "Quick replies" chip row sits above the message box: Continue, Summarize, Run the tests and "/ Commands". A chip fills the message box and does not send.
- The phone Terminals list becomes grouped cards (Needs you, Working, Idle and ended) with small icon indicators for status, branch, +/- line counts, permission mode and "runs on the PC". A tap-open icon legend explains them, and New session opens a sheet.
- The server adds a cached `git diff --shortstat` result per session folder to the terminal list rows, and the list rows carry the session's permission mode. There is no diff route.
- The last-activity text and time come from the Live list, joined on the Claude session id. A session with no live match shows its start or end time.

Out of scope: the git "Changes" tab and its route, the desktop split view and collapsible sidebar, and the tablet drawer.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-terminal`: adds requirements for the phone session header, the session strip and switcher, the quick replies, and the phone Terminals list with its legend and line counts.

## Impact

- `api/`: the terminal list service and its schema gain the line-count and mode fields; a small cached git helper is added. Wiki: API routes, terminals page.
- `web/`: `TerminalViewPage`, `SessionDock`, `MessageBox`, `TerminalsPage`, new strip, sheet and card components, and `types.ts` (`git_branch` on `LiveSession`, the new row fields).
- No new route and no new dependency. The `browser-terminal` spec and the Terminals page wiki page are updated.
