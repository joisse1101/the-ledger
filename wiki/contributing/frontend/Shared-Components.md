# Frontend: shared components

This page explains the components and helpers shared across pages: the responsive list, `ButtonSelector`, `ConfirmDialog`, the session actions menu and follow-up lines, and the formatting functions. Read it before changing them.

> Requirements live in `openspec/specs/responsive-layout/spec.md`. This page describes how the code meets them, not what it must do.

## Responsive list (`web/src/components/list/`)

`ResponsiveList` picks `ListTable` (medium and wide) or `ListCards` (narrow) by viewport. Only one is ever mounted, and both take the same `columns`, `rows`, `rowId` and `onSelect`, so switching layouts never changes what is shown or its order.

A `ListColumn` carries these settings:

- `priority`, the table setting: `"high"` is shown at medium and up, `"low"` only at wide.
- `cardPriority`, set independently for the narrow card layout: `"primary"`, `"secondary"` or `"hidden"`. It defaults from `priority` when omitted.
- `weight`, optional (default 1), the column's relative width in `ListTable`. The table uses `table-layout: fixed` with a `<colgroup>`; each visible column gets its weight divided by the sum of the visible weights, as a percentage, so hiding low-priority columns at medium width re-shares the space. Long text overflows with an ellipsis (full text in the cell's `title`) and the table never scrolls sideways. A header also ellipsizes, but its sort arrow always stays visible; give a column with a long header enough weight to show it whole.
- `sortKey`, optional, which makes `ListTable`'s header clickable and sortable.

`ResponsiveList` also takes an optional `selectColumn`, the key of the column whose table cell holds the row's select button. It defaults to the first visible column, also when that column is hidden at the current width, and `ListCards` ignores it.

Cards have no headers, so on narrow screens `AllList` offers a "Sort by" `<select>` instead.

## `ButtonSelector`

Files: `web/src/components/ButtonSelector.tsx` and its `.module.css`.

`ButtonSelector` is a controlled row of toggle buttons (`value`/`onChange`, generic over string or number values). It is single-select by default, as a radio group with `onChange(value)`. With `multiple` it uses toggle buttons, and `value` and `onChange` are arrays. It has no form binding, because this app has no forms.

### Narrow screens

On a phone the options wrap onto extra rows as separate rounded buttons; on wider screens one row scrolls sideways inside its own box if it must. `web/src/hooks/useCanSideScroll.ts` fades whichever edge has more to reveal, using a CSS mask on the scroller driven by `data-fade-start` and `data-fade-end`.

### Look

The look is the ui-library's `.btn.btn-option`: joined segments with only the outer corners rounded, via `--radius-md` in `tokens.css`, at the app's `--tap` height. The scroller's padding and matching negative margin (`--glow-room`, no fixed `width`) exist so its clipping does not cut off the focus ring and hover glow.

### Tests

`test-setup.ts` stubs `ResizeObserver` since jsdom lacks it.

## `ConfirmDialog`

Files: `web/src/components/ConfirmDialog.tsx` and its `.module.css`.

`ConfirmDialog` is a small generic confirmation modal on a native `<dialog>`. It is kept mounted and synced to `open` (`showModal()`/`close()`), like `SessionDialog` but not full-screen on narrow viewports. The `sheet` prop draws it as a bottom sheet, pinned to the bottom edge at full width, instead of a centred card. Sessions' inline `DeleteControls` still confirms inline. The flag, Continue, session picker and old-handovers dialogs are built on it with `drawn`; on a narrow screen those are full-screen sheets, with the title at the top, the buttons at the bottom and a close button that only shows there. When a dialog closes or is removed, focus goes back to what had it before.

Its props are:

- `open`
- `title`, text or elements
- `children`
- `confirmLabel`. Null draws no confirm button
- `pending`
- `error`
- `onConfirm`
- `onCancel`
- `confirmTone` and `confirmDisabled`, optional
- `cancelLabel`, optional. Null draws no dismiss button; Esc and the backdrop still call `onCancel`
- `cancelTip` and `confirmTip`, optional: tooltips (`HintTip`) on the two buttons, drawn above the button row and no wider than it, so the dialog never cuts them off
- `extraActions`, optional: more buttons, between the dismiss and the confirm button
- `className`, optional: an extra class, for a wider dialog
- `drawn`, optional: the look of the flag and Continue dialogs' design (quiet dismiss button, their title, border and fields, a solid grey off button, the reason at the left)
- `step`, optional: names the step of a dialog with several. When it changes, the focus moves to the element marked `data-step-focus`, else to the title, unless a field is being typed in or the dialog is `pending`
- `confirmTipHidden`, optional: keeps the action's tooltip off the screen, where it would cover a message
- `actionsNote`, optional: a short reason shown beside the buttons, which also describes the action button (`aria-describedby`)

While `pending`, both buttons are disabled and Esc and backdrop clicks are ignored. Otherwise all three call `onCancel`.

The buttons are ordered Cancel, then the action, and the `<dialog>` carries `aria-modal="true"`. When `error` is set and the action is not `pending`, the action button reads "Retry" instead of `confirmLabel` and calls `onConfirm` again.

`test-setup.ts` stubs `showModal` and `close` where jsdom lacks them. Tests therefore cannot check native behavior such as focus trapping, and that is verified by hand.

## Session actions, menus and follow-up words

These are shared by the All sessions list, the session card and the Timeline card, so one session has the same words and actions wherever it shows.

### `ActionsMenu`

Files: `web/src/components/ActionsMenu.tsx` and its `.module.css`.

`ActionsMenu` is a "…" button that opens a menu (the menu button pattern). It takes a `label`, which names the button and the menu, and `items`, each with a `label`, a `hint` that says what comes next, and optionally `off` (why it cannot be used), `keepOpen` and `onSelect`.

Arrow keys, Home and End move between items, Enter chooses, and Escape, Tab or a press outside close it. Only one menu is open at a time. The panel is fixed to the window and opens to the side with more room, scrolling inside itself, so a table cell or card that hides overflow cannot cut it off. An off item keeps the focus and has `aria-disabled`, so its reason can be read with the keyboard. The focus goes back to the button before an item's action runs, so a dialog opened from a menu returns it there.

### Which actions a session has

`sessionActions` in `web/src/lib/sessionActions.ts` is a pure function from a session (status, folder, handover, the server's Claude reasons, this PC or not) to its actions, their words and the reason each is off. It takes the surface: `"row"` puts everything in the menu, `"card"` splits the main buttons from the menu, and `"session"` is the session card's buttons. Another device gets only the reading actions, plus Summarise as off on a Timeline card. Change which actions a session has there, not in a component.

`menuItems` in `web/src/components/sessions/sessionMenu.tsx` turns the menu actions into `ActionsMenu` items. Copy resume command keeps the menu open and reports there, and shows the command when the clipboard refuses it.

### Small shared parts

The parts below are in `web/src/components/sessions/`.

- `FollowUpLine` draws "Waiting in Follow-ups", "Continued in" and "Continues" from the payload's `follow_up`, each linking to the follow-up's trail.
- `FollowUpRetry`, in the same file, offers to create a handover's follow-up again.
- `FlagTag` draws the "N flagged" tag.
- `FlagPanel` is what a filled flag opens: the status, the continuing session, View in Follow-ups and Mark done with Undo. It exports `ViewInFollowUpsButton`, which checkpoint rows use too.
- `HintTip floating` fixes the bubble to the window, for a control inside a scrolling box that would cut it off
- `HintTip` keeps its bubble shut after a panel or menu closes with the focus on its button, until the focus leaves or the pointer returns. `focusWithoutTip` does the same for a focus moved in code.

## Formatting helpers

`web/src/lib/format.ts` holds display formatting for API values:

- `formatTime`
- `formatDateTime`
- `formatCost`
- `formatContext`
- `formatText`
- `formatCount`

Every one renders `"--"` for a missing value.

`web/src/lib/tokens.ts` holds `humanizeTokens` and `formatGrowth`. They are a deliberate port of `api/app/domain/context/formatting.py`'s `humanise_tokens` and `format_growth`, so the two languages agree on what a context figure reads as. The API already sends a ready-made `label` string for the Live list from the Python formatter directly. These functions are for the raw numbers the API sends elsewhere: the All list's Context column and the detail view's "Current context" figure.
