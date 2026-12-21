# Proposal

## Why

The expanded widget header carries seven controls (break countdown, two brightness suns, AFK,
Remote, the Ledger button, collapse) of different heights. For a small always-on-top window that
is too many, and most are rarely used. Moving them into one menu leaves the header calm, and the
menu has room for a small joke for the person who owns the widget (issue #137).

## What Changes

- The expanded header shows only the break countdown, Remote, a "More" (⋯) button and collapse,
  all 22 px tall. Remote stays because its dot shows state at a glance.
- **BREAKING** (for the user's habits, not an API): the two sun buttons, the AFK button and the
  Ledger button leave the header.
- "More" opens a small menu under the widget, in the hover windows' style, with:
  - AFK: a switch with a state dot, hidden when the chime script is not installed (as today).
  - Opacity: one − / 100% / + control replacing the suns, 10% a click, 10% to 100%.
  - Open the Ledger: opens the dashboard; hovering it still shows the GitHub projects list.
  - "…I'm WORKING 😰": opens the mock usage window.
  The menu closes on a second click of More and when the widget collapses.
- A new mock usage window: a standalone settings-style window about 860 px wide with a title bar,
  a sidebar with joke subtitles, three draggable usage bars (Current session, Elbow grease, Heavy
  lifting) coloured blue, amber and red by value, a "Limit resets" section that always has
  "0 available" and a greyed "Reset for free" button that rolls a random spunky message, and
  "For entertainment purposes only". It is dragged by its title bar, stays reachable on screen,
  and never talks to the backend.
- The collapsed pill is unchanged.

## Capabilities

### New Capabilities

None. The usage window is part of the widget and lives in the `desktop-widget` spec.

### Modified Capabilities

- `desktop-widget`: the header's buttons change; AFK, the transparency control and the projects
  hover move into a new More menu; the break countdown's position is restated; new requirements
  for the More menu, the opacity control and the mock usage window.

## Impact

- Widget code only: `widget/src/renderer/` (header markup, wiring, styles, new menu and usage
  pages), `widget/src/main/` (two new windows and their IPC), `widget/src/preload/` (two new
  preloads), `widget/src/shared/` (channels and types), `widget/scripts/copy-static.mjs`, and the
  widget's tests.
- Docs: `wiki/contributing/services/Widget.md`.
- No backend, web or gateway change. The widget still talks to the backend on loopback only; the
  usage window makes no requests at all.
