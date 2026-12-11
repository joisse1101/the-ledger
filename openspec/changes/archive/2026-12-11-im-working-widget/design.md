# Design

## Context

The widget's list window (`widget/src/main/window.ts`) is about 420 px wide and its height follows
its content: the renderer reports the height and main resizes the window. Hover cards already live
in a separate window (`main/tooltipWindow.ts`). It is non-focusable and ignores the mouse, and it is
placed under the widget by `placeTooltip` (`main/remoteTooltip.ts`). The break window
(`main/breakWindow.ts`) is the existing example of a second window that takes clicks. It is
focusable but shown with `showInactive`. Every page runs sandboxed with `style-src 'self'`, so
inline `style=` attributes are blocked. Setting a custom property through
`element.style.setProperty` is allowed, and `app.ts` already does it for `--bg-alpha`.

The look is drawn on the Ledger Pages canvas: the `Widget`, `WidgetStates` and `WidgetUsage` boards
and `app/widget.css`. Its `.wg-menu` and `.wg-usage` rules are the visual reference for this change.

## Goals / Non-Goals

**Goals:**

- Keep the widget window's size logic untouched: the menu and the usage window never resize it.
- Keep every new page under the same sandbox, CSP and navigation guards as the existing windows.
- Put the logic that can be tested (placement, clamping, colours, quips, reset time) in pure
  functions with injected time and randomness.

**Non-Goals:**

- No keyboard navigation inside the menu beyond normal button focus.
- No persistence for the usage window's slider values or position: each opening starts fresh.
- No change to the tray menu, the break window, or the backend.

## Decisions

### The More menu is its own window

The menu lives in a new `main/menuWindow.ts` with `menu.html`, `menu.css` and `menu.ts` in the
renderer and `preload/menu.ts`. It is frameless, always on top at the `'screen-saver'` level, has
no taskbar entry, and is focusable but shown with `showInactive`, as the break window is. It sits
under the widget, placed by `placeTooltip` from the widget's bounds.

An in-page dropdown was rejected because the widget's height follows its content, so a dropdown
would be clipped or would force a resize. A native `Menu.popup` was rejected because it cannot
hover an item to show the projects list, and it cannot hold the −/100%/+ stepper or the widget's
style.

### Main owns the menu's state

Main holds whether the menu is open and pushes it to the widget on a new `menuState` channel, so
More can show `aria-expanded`. The widget sends `toggleMenu`. The menu window receives the same
`afkState` and `opacity` pushes the widget gets, and its first push happens on `did-finish-load`.
Its actions use `setAfk`, `openLedger` and `ledgerHover` as they are, plus three new channels:
`stepOpacity`, `openUsage` and `closeMenu`.

The menu closes when any of these happens:

- More is pressed a second time.
- The widget collapses or is hidden from the tray.
- Open the Ledger or "…I'm WORKING" is chosen.
- Focus leaves both the widget and the menu. On `blur` of either window, main waits one tick and
  closes the menu unless `BrowserWindow.getFocusedWindow()` is one of the two.

The menu follows the widget's `move` and `resize` events. The widget's own size changes from
`setContentHeight` emit no `resized` event, so `setContentHeight` re-places the menu itself.

### Opacity steps in main, as whole percentages

A new `stepOpacity(direction)` in main adds or removes 10 points on an integer percent, clamps it
to 10–100, stores `percent / 100` through the existing `setOpacity` path, and pushes the value to
both windows. This replaces the renderer's `step()` and the `#fade`/`#solid` buttons. Two
renderers that each step their own copy could race, and repeated float steps drift.

### AFK failures show in the menu

The widget's note bar is out of sight under the menu. The menu therefore gets a one-line status
row that shows "Couldn't change AFK" for three seconds when `setAfk` resolves false, using the same
three seconds as the widget's note.

### The projects tooltip sits beside the menu

`TooltipSlot` today draws every source at the widget's bounds, which is where the menu now is, so
the projects list would cover the menu. Each source gets its own anchor instead. `'remote'` keeps
the widget's bounds with `placeTooltip`. `'projects'` uses the menu's bounds with a new pure
`placeBeside(anchor, size, workArea)`: to the left of the menu, or to the right when there is no
room on the left, clamped into the work area. Opening the menu hides any shown Remote tooltip. The
tooltip window stays non-focusable, so showing it never closes the menu.

### The usage window is an ordinary window

The usage window lives in a new `main/usageWindow.ts` with `usage.html`, `usage.css`, `usage.ts`
and `usageView.ts` in the renderer and `preload/usage.ts`, whose only call is `close()`. It is
860 × 680, frameless and not resizable. It is **not** always on top and keeps its taskbar entry,
and it is shown with `show()` and `focus()`. The user opened it on purpose, and a window that size
at screen-saver level would cover everything with no way to find it again. Only one exists: a
second open restores and focuses it. Main destroys it in `before-quit`, together with the menu
window.

### Dragging uses the OS and is clamped after the move

The title bar uses `-webkit-app-region: drag`. The ×, the sliders and the reset button are
`no-drag`, so they keep their clicks, and pressing × never starts a drag. Dragging by hand over IPC
is not needed.

On `moved`, main runs a new pure `keepTitleBarReachable(bounds, workAreas, barHeight)`. It picks
the work area nearest the window, keeps the title bar's top inside that area vertically, and keeps
at least 120 px of the title bar inside it horizontally. When the position changes it calls
`setPosition`, because `setBounds` can grow the window a pixel at a time on displays with
fractional scaling. `clampToDisplays` is not reused, because it accepts any 48 px of the whole
window on a display, which can leave the title bar above the screen, and it jumps to a corner
instead of nudging the window back.

### The usage page draws from pure helpers

`usageView.ts` exports:

- `barLevel(percent)`, which returns `'ok'` below 70, `'warn'` from 70 and `'bad'` from 90.
- `resetLabel(now)`, which returns the time in two hours, such as "Resets at 4:15 PM".
- `pickQuip(previous, random)`, which returns an index that differs from `previous` whenever there
  is more than one quip.
- `QUIPS`, the 15 messages on the canvas.

`usage.ts` takes `Date.now()` and `Math.random()` once and passes them in. A bar's colour is a
`data-level` attribute that CSS maps to blue, amber or red. Its fill percentage is the `--p` custom
property, set with `style.setProperty`, which the CSP allows. The slider handle is 8 px tall and
the bar's colour, so it blends into the bar, as on the canvas.

The heading follows the canvas, "Your patience level" with the plan label "Super-human". The issue
said "Your usage limits", but the canvas is the later, hand-edited source.

### The header

`index.html` keeps `#countdown`, `#remote` and `#collapse`, and gains
`#more` (`aria-haspopup="menu"`). `#fade`, `#solid`, `#afk` and `#ledger` are removed. The
`.actions button` rule sets `height: 22px` and `inline-flex` centring, so all three buttons are the
same height. While AFK is on, the countdown keeps dimming through `data-state="paused"` on the
break-countdown push, as it does today. The widget still receives `afkState` but no longer draws an
AFK button.

## Risks / Trade-offs

- [Risk] The first click on the inactive menu window might only activate it on some setups. →
  Mitigation: the break window already takes clicks in this mode, and the manual check in tasks
  covers it. The fallback is `focusable: false`, which still takes mouse clicks.
- [Risk] Closing the menu when focus leaves could race with the More click, closing the menu and
  then reopening it. → Mitigation: clicking More focuses the widget, so the one-tick check sees the
  widget as focused and leaves the menu open. The toggle then closes it as intended.
- [Risk] Three extra windows mean more memory. → Mitigation: the menu is created on first use and
  hidden between uses, as the tooltip window is. The usage window is destroyed when it closes.
- [Trade-off] The joke window looks like a real settings screen. → It carries the disclaimer, uses
  invented names ("Elbow grease", "Heavy lifting", joke sidebar subtitles), and makes no requests.
